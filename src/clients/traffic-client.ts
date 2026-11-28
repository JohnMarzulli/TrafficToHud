import * as WebSocket from "ws";
import { predictFlightPath } from "../traffic/flight-path-prediction";
import { TrackHistory } from "../traffic/track-history";

const StratuxAddress: string = "192.168.10.1";
const SecondsToRunTrafficGarbageCollection: number = 5;
const SecondsToPurgeReport: number = 15;
const SecondsToCheckSocketClient: number = 1;
const WebSocketTimeoutSeconds: number = 10;

const icaoAddressKey: string = "Icao_addr";
const registrationNumberKey: string = "Reg";
const tailNumberKey: string = "Tail";
const trafficReliableKey: string = "Position_valid";
const latitudeKey: string = "Lat";
const longitudeKey: string = "Lng";
const onGroundKey: string = "OnGround";
const transponderCodeKey: string = "Squawk";
const distanceKey: string = "Distance";
const altitudeKey: string = "Alt";
const bearingKey: string = "Bearing";
const trackKey: string = "Track";
const speedKey: string = "Speed";
const gnsDeltaKey: string = "GnssDiffFromBaroAlt";
const speedValidKey: string = "Speed_valid";
const verticalSpeedKey: string = "Vvel";
const stratuxTurnRateKey: string = "TurnRate";
const predictionKey: string = "Prediction";

const DefaultPredictionSeconds: number = 60;
const MinimumPredictionSeconds: number = 5;
const MaximumPredictionSeconds: number = 300;

const secondsSinceLastReportKey: string = "secondsSinceLastReport";
const displayNameKey: string = "displayName";

const unknownDisplayName = "UNKNOWN";

class JsonPackage extends Map<string, any> { }
class TrafficResponsePackage extends Map<string, JsonPackage> { }

let trafficCache: TrafficResponsePackage = new Map<string, JsonPackage>();
let trackHistories: { [icaoAddress: string]: TrackHistory; } = {};
let lastWebsocketReportTime: number = 0;
let WebSocketClient: WebSocket;

/**
 * Get the number of seconds since the given time.
 *
 * @param {number} lastTime The time we want to get the time since.
 * @returns {number} The number of seconds between NOW and the given time.
 */
function getSecondsSince(
  lastTime: number
): number {
  if (lastTime == null) {
    return 0.0;
  }

  return (Date.now() - lastTime) / 1000;
}

function hasGpsKeys(
  inReport: JsonPackage
): boolean {
  return inReport != null
    && inReport[latitudeKey] != null
    && inReport[longitudeKey] != null;
}

function isReliableReport(
  inReport: JsonPackage
): boolean {
  return inReport != null
    && inReport[trafficReliableKey] != null
    && inReport[trafficReliableKey];
}

function containsKeyAndValueIsNonNull(
  inReport: JsonPackage,
  requiredKeyName: string
): boolean {
  return (requiredKeyName in inReport) && (inReport[requiredKeyName] != null);
}

function containsRequiredKeysToBeReliable(
  inReport: JsonPackage
): boolean {
  const requiredKeys = [
    latitudeKey,
    longitudeKey,
    trafficReliableKey,
    secondsSinceLastReportKey,
    icaoAddressKey,
    onGroundKey,
    distanceKey,
    altitudeKey,
    bearingKey
  ];

  let requiredKeysAreNonNull: boolean = true;
  requiredKeys.forEach(requiredKeyName => {
    requiredKeysAreNonNull = requiredKeysAreNonNull && containsKeyAndValueIsNonNull(inReport, requiredKeyName);
  });

  return requiredKeysAreNonNull;
}

/**
 * Is the report "reliable" and this should be returned to be
 * shown in the HUD?
 *
 * @param {JsonPackage} inReport The report that we want to test.
 * @returns {boolean} True if the traffic has a valid position.
 */
function isReliableTraffic(
  inReport: JsonPackage
): boolean {
  return containsRequiredKeysToBeReliable(inReport)
    && hasGpsKeys(inReport)
    && isReliableReport(inReport);
}

/**
 * Get the name that should be displayed on the HUD
 * for this traffic.
 *
 * Uses the registration mark if available, then the
 * the call sign/tail number, then finally the ICAO code.
 *
 * @param {JsonPackage} trafficReport The traffic we want to get a display name for.
 * @returns {string} The display name for the traffic.
 */
function getDisplayName(
  trafficReport: JsonPackage
): string {
  if (trafficReport == null) {
    return unknownDisplayName;
  }

  return trafficReport[tailNumberKey]
    ?? trafficReport[registrationNumberKey].toString()
    ?? trafficReport[icaoAddressKey].toString()
    ?? unknownDisplayName;
}

function isRequestInvalid(
  req: any
): boolean {
  return (req == null || req.params == null || req.params.id == null);
}

function getTrafficResponseSubPackage(
  icaoAddress: string
): any {
  let secondsSince: number = 0;

  if (icaoAddress in trafficCache && secondsSinceLastReportKey in trafficCache[icaoAddress]) {
    secondsSince = trafficCache[icaoAddress][secondsSinceLastReportKey];
  }

  return {
    secondsSinceLastReport: getSecondsSince(secondsSince),
    tailNumber: getDisplayName(trafficCache[icaoAddress])
  };
}

/**
 * Take a traffic report and then merge in the latest data
 * that came from the WebSocket.
 *
 * Handles incremental updates to the traffic, merging new portions
 * of the report into the existing data.
 *
 * @private
 * @static
 * @param {JsonPackage} report The incoming traffic report.
 * @returns {void}
 * @memberof TrafficClient
 */
function reportTraffic(
  report: JsonPackage
): void {
  try {
    if (report == null) {
      return;
    }

    const icaoAddress: string = report[icaoAddressKey].toString();

    // Create the entry if it is not already there.
    if (trafficCache[icaoAddress] == null) {
      trafficCache[icaoAddress] = report;
      //console.debug(`TRAFFIC:${Date.now().toLocaleString()}: Adding ${icaoAddress}`);
    } else {
      // Now go and perform the painful merge
      Object.keys(report).forEach(key => {
        trafficCache[icaoAddress][key] = report[key];
      });
    }

    lastWebsocketReportTime = Date.now();
    trafficCache[icaoAddress][secondsSinceLastReportKey] = lastWebsocketReportTime;

    recordTrackSample(icaoAddress, trafficCache[icaoAddress], lastWebsocketReportTime);
  } catch (e) {
    console.error(`Issue merging report into cache:${e}`);
  }
}

/**
 * Add the target's current track to its history so that
 * the turn rate can be estimated.
 *
 * @param {string} icaoAddress The target the report is for.
 * @param {JsonPackage} mergedReport The target's report, after the latest data was merged in.
 * @param {number} time When the report was received (ms since epoch).
 */
function recordTrackSample(
  icaoAddress: string,
  mergedReport: JsonPackage,
  time: number
): void {
  if (!isNumber(mergedReport[trackKey]) || !hasGpsKeys(mergedReport)) {
    return;
  }

  if (trackHistories[icaoAddress] == null) {
    trackHistories[icaoAddress] = new TrackHistory();
  }

  trackHistories[icaoAddress].addSample(
    time,
    mergedReport[trackKey],
    mergedReport[latitudeKey],
    mergedReport[longitudeKey]
  );
}

function isNumber(
  value: any
): boolean {
  return typeof value === "number" && isFinite(value);
}

/**
 * Get how many seconds ahead the client wants the
 * flight path predictions to go.
 *
 * Uses the optional `predictSeconds` query parameter.
 *
 * @param {*} req The incoming request.
 * @returns {number} The number of seconds to predict, clamped to a sane range.
 */
function getRequestedPredictionSeconds(
  req: any
): number {
  const requested: number = Number(req?.query?.predictSeconds);

  if (!isNumber(requested) || requested <= 0) {
    return DefaultPredictionSeconds;
  }

  return Math.min(MaximumPredictionSeconds, Math.max(MinimumPredictionSeconds, requested));
}

/**
 * Get the turn rate for a target.
 *
 * Prefers the rate estimated from our own track history, falls back
 * to a turn rate reported by Stratux (if any), and otherwise assumes straight flight.
 */
function getTurnRateDegreesPerSecond(
  icaoAddress: string,
  sourceTraffic: JsonPackage
): number {
  const history: TrackHistory = trackHistories[icaoAddress];
  const estimatedTurnRate: number | null = history != null
    ? history.getTurnRateDegreesPerSecond()
    : null;

  if (estimatedTurnRate != null) {
    return estimatedTurnRate;
  }

  return isNumber(sourceTraffic[stratuxTurnRateKey])
    ? sourceTraffic[stratuxTurnRateKey]
    : 0;
}

/**
 * Is the target airborne and moving with a known track and speed?
 */
function canPredictPath(
  sourceTraffic: JsonPackage
): boolean {
  const isAirborne: boolean = !sourceTraffic[onGroundKey];
  const hasTrack: boolean = isNumber(sourceTraffic[trackKey]);
  const hasSpeed: boolean = sourceTraffic[speedValidKey] !== false
    && isNumber(sourceTraffic[speedKey])
    && sourceTraffic[speedKey] > 0;

  return isAirborne && hasTrack && hasSpeed;
}

/**
 * Build the predicted flight path for a target.
 *
 * @param {string} icaoAddress The target.
 * @param {JsonPackage} sourceTraffic The raw cached report for the target.
 * @param {number} altitude The altitude to start the prediction from.
 * @param {number} secondsAhead How far ahead to predict.
 * @returns The prediction, or null if the target is on the ground or lacks track/speed.
 */
function getPrediction(
  icaoAddress: string,
  sourceTraffic: JsonPackage,
  altitude: number,
  secondsAhead: number
): any {
  if (!canPredictPath(sourceTraffic)) {
    return null;
  }

  return predictFlightPath(
    {
      latitude: sourceTraffic[latitudeKey],
      longitude: sourceTraffic[longitudeKey],
      altitude: altitude,
      track: sourceTraffic[trackKey],
      speedKnots: sourceTraffic[speedKey],
      verticalSpeedFeetPerMinute: isNumber(sourceTraffic[verticalSpeedKey]) ? sourceTraffic[verticalSpeedKey] : 0,
      turnRateDegreesPerSecond: getTurnRateDegreesPerSecond(icaoAddress, sourceTraffic)
    },
    secondsAhead
  );
}

/**
 * Static class to package up the traffic client, websocket
 * helpers, and all of the other fun stuff to get the code
 * running nicely.
 *
 * @export
 * @class TrafficClient
 */
export class TrafficClient {
  /**
   * Looks at all of the existing traffic reports and then
   * prunes out anything that is old and should not be shown.
   *
   * @static
   * @memberof TrafficClient
   */
  public static garbageCollectTraffic(): void {
    let keptCount: number = 0;
    let purgedCount: number = 0;

    let newTrafficReport: TrafficResponsePackage = new Map<string, JsonPackage>();
    Object.keys(trafficCache).forEach(icaoCode => {
      const secondsSinceLastReport: number = getSecondsSince(
        trafficCache[icaoCode][secondsSinceLastReportKey]
      );

      if (secondsSinceLastReport > SecondsToPurgeReport) {
        ++purgedCount;
      } else {
        newTrafficReport[icaoCode] = trafficCache[icaoCode];
        ++keptCount;
      }
    });

    trafficCache = newTrafficReport;

    const now: number = Date.now();
    const keptHistories: { [icaoAddress: string]: TrackHistory; } = {};
    Object.keys(trackHistories).forEach(icaoCode => {
      if (icaoCode in trafficCache) {
        trackHistories[icaoCode].prune(now);
        keptHistories[icaoCode] = trackHistories[icaoCode];
      }
    });

    trackHistories = keptHistories;

    //console.debug(`TRAFFIC:GC: Kept ${keptCount}, purged ${purgedCount}`);
  }

  /**
   * Triggers the websocket to be torn down and then rebuilt.
   *
   * @static
   * @memberof TrafficClient
   */
  public static resetWebSocketClient(): void {
    this.createWebSocketClient();
  }

  /**
   * Creates a new websocket. Sets up all of the callbacks
   * so traffic reports and error handling are performed.
   *
   * @static
   * @returns {WebSocket}
   * @memberof TrafficClient
   */
  public static createWebSocketClient(): void {
    if (WebSocketClient != null) {
      WebSocketClient.close();
    }

    WebSocketClient = new WebSocket(`ws://${StratuxAddress}/traffic`);

    WebSocketClient.onopen = function () {
      console.log("Traffic Socket open");
      lastWebsocketReportTime = Date.now();
    };

    WebSocketClient.onerror = function (error) {
      console.error(`TRAFFIC ERROR:${error.message}`);
    };

    WebSocketClient.onmessage = function (message) {
      try {
        const json = JSON.parse(message.data.toString());
        reportTraffic(json);
      } catch (e) {
        console.log(`${e}: Error handling traffic report:`, message.data);
      }
    };
  }

  /**
   * Checks on the WebSocket to see if it needs to be torn
   * down and rebuilt.
   *
   * Making sure the socket is always active is the highest
   * priority of this module.
   *
   * @static
   * @memberof TrafficClient
   */
  public static checkWebSocket(): void {
    if (
      WebSocketClient == null ||
      getSecondsSince(lastWebsocketReportTime) > WebSocketTimeoutSeconds
    ) {
      TrafficClient.createWebSocketClient();
    }
  }

  /**
   * Returns a dictionary that will become the JSON status of the service and the web socket.
   *
   * @private
   * @returns {*}
   * @memberof RestServer
   */
  public static getServiceStatusResponseBody(
    req: Request
  ): any {
    return {
      socketStatus: WebSocketClient != null ? WebSocketClient.readyState : 0,
      socketTimeSinceLastTraffic: getSecondsSince(lastWebsocketReportTime),
      trackedTrafficCount: Object.keys(trafficCache).length
    };
  }

  /**
   * Get a dictionary to be turned into JSON
   * that gives an overview of the traffic.
   * This is a greatly reduced package to save
   * on transfer time.
   *
   * @static
   * @param {Request} req
   * @returns {Map<string, JsonPackage>}
   * @memberof TrafficClient
   */
  public static getTrafficOverviewResponseBody(
    req: Request
  ): TrafficResponsePackage {
    const response: TrafficResponsePackage = new Map<string, JsonPackage>();

    Object.keys(trafficCache).forEach(icaoCode => {
      response[icaoCode] = getTrafficResponseSubPackage(icaoCode);
    });

    return response;
  }

  /**
   * Get a dictionary to be turned into JSON
   * that is the complete, RAW data known about
   * the current traffic situation.
   *
   * This can be large to transfer.
   *
   * @static
   * @param {Request} req
   * @returns {TrafficResponsePackage}
   * @memberof TrafficClient
   */
  public static getTrafficFullResponseBody(
    req: Request
  ): TrafficResponsePackage {
    return trafficCache;
  }

  /**
   * Get a dictionary to be turned into JSON
   * of the traffic that is considered reliable
   * and CAN be shown in the HUD.
   *
   * Uses a slightly different format so as to normalize
   * the display names.
   *
   * Each target also includes a "Prediction" of its flight path
   * (or null if it is on the ground or lacks track/speed).
   * The optional `predictSeconds` query parameter controls how far
   * ahead the prediction goes (default 60 seconds).
   *
   * @static
   * @param {Request} req
   * @returns {TrafficResponsePackage}
   * @memberof TrafficClient
   */
  public static getTrafficReliableResponseBody(
    req: Request
  ): TrafficResponsePackage {
    let outReliableTraffic: TrafficResponsePackage = new Map<string, JsonPackage>();
    const predictionSeconds: number = getRequestedPredictionSeconds(req);

    Object.keys(trafficCache).forEach(icaoCode => {
      if (isReliableTraffic(trafficCache[icaoCode])) {
        const displayValue: string = getDisplayName(trafficCache[icaoCode]);
        let gnsDelta = 0;
        const sourceTraffic = trafficCache[icaoCode];

        if (sourceTraffic != undefined && sourceTraffic != null) {

          if (gnsDeltaKey in sourceTraffic) {
            const sourceTrafficGns = sourceTraffic[gnsDeltaKey];

            if (sourceTrafficGns != undefined && sourceTrafficGns != null) {
              gnsDelta = sourceTrafficGns;
            }
          }

          outReliableTraffic[icaoCode] = new Map<string, JsonPackage>();
          outReliableTraffic[icaoCode][displayNameKey] = displayValue;
          outReliableTraffic[icaoCode][secondsSinceLastReportKey] = sourceTraffic[secondsSinceLastReportKey];
          outReliableTraffic[icaoCode][latitudeKey] = sourceTraffic[latitudeKey];
          outReliableTraffic[icaoCode][longitudeKey] = sourceTraffic[longitudeKey];
          outReliableTraffic[icaoCode][onGroundKey] = sourceTraffic[onGroundKey];
          outReliableTraffic[icaoCode][distanceKey] = sourceTraffic[distanceKey];
          outReliableTraffic[icaoCode][altitudeKey] = sourceTraffic[altitudeKey] - gnsDelta;
          outReliableTraffic[icaoCode][bearingKey] = sourceTraffic[bearingKey];

          if (trackKey in sourceTraffic) {
            outReliableTraffic[icaoCode][trackKey] = sourceTraffic[trackKey];
          }

          if (speedKey in sourceTraffic) {
            outReliableTraffic[icaoCode][speedKey] = sourceTraffic[speedKey];
          }

          outReliableTraffic[icaoCode][predictionKey] = getPrediction(
            icaoCode,
            sourceTraffic,
            outReliableTraffic[icaoCode][altitudeKey],
            predictionSeconds
          );
        }
      }
    });

    return outReliableTraffic;
  }

  /**
   * Get a dictionary to be turned into JSON that is just the RAW
   * data about the given traffic.
   *
   * Takes an ICAO integer as the parameter.
   *
   * If a bad code is given, an empty set is returned.
   *
   * @static
   * @param {*} req The request that will containing the identifier of the traffic we want to get the details of.
   * @returns {*}
   * @memberof TrafficClient
   */
  public static getTrafficDetailsResponseBody(
    req: any
  ): any {
    return isRequestInvalid(req)
      ? {}
      : getCachedItemFromValidRequest(req);
  }
}

/**
 * Given a request, attempt to retrieve it from the cache.
 *
 * @param {{ params: { id: string; }; }} req The request that needs the cached item
 * @returns Any item found in the cache, otherwise a list of items in the cache.
 */
function getCachedItemFromValidRequest(
  req: { params: { id: string; }; }
) {
  let cachedItem = null;
  try {
    const key: number = Number(req?.params?.id);

    cachedItem = trafficCache[key];
  } catch {
    cachedItem = Object.keys(trafficCache);
  }

  return cachedItem;
}

setInterval(
  TrafficClient.garbageCollectTraffic,
  SecondsToRunTrafficGarbageCollection * 1000
);
setInterval(TrafficClient.checkWebSocket, SecondsToCheckSocketClient * 1000);
