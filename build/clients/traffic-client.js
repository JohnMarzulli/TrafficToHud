"use strict";
var __extends = (this && this.__extends) || (function () {
    var extendStatics = function (d, b) {
        extendStatics = Object.setPrototypeOf ||
            ({ __proto__: [] } instanceof Array && function (d, b) { d.__proto__ = b; }) ||
            function (d, b) { for (var p in b) if (b.hasOwnProperty(p)) d[p] = b[p]; };
        return extendStatics(d, b);
    };
    return function (d, b) {
        extendStatics(d, b);
        function __() { this.constructor = d; }
        d.prototype = b === null ? Object.create(b) : (__.prototype = b.prototype, new __());
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.TrafficClient = void 0;
var WebSocket = require("ws");
var flight_path_prediction_1 = require("../traffic/flight-path-prediction");
var track_history_1 = require("../traffic/track-history");
var StratuxAddress = "192.168.10.1";
var SecondsToRunTrafficGarbageCollection = 5;
var SecondsToPurgeReport = 15;
var SecondsToCheckSocketClient = 1;
var WebSocketTimeoutSeconds = 10;
var icaoAddressKey = "Icao_addr";
var registrationNumberKey = "Reg";
var tailNumberKey = "Tail";
var trafficReliableKey = "Position_valid";
var latitudeKey = "Lat";
var longitudeKey = "Lng";
var onGroundKey = "OnGround";
var transponderCodeKey = "Squawk";
var distanceKey = "Distance";
var altitudeKey = "Alt";
var bearingKey = "Bearing";
var trackKey = "Track";
var speedKey = "Speed";
var gnsDeltaKey = "GnssDiffFromBaroAlt";
var speedValidKey = "Speed_valid";
var verticalSpeedKey = "Vvel";
var stratuxTurnRateKey = "TurnRate";
var predictionKey = "Prediction";
var DefaultPredictionSeconds = 60;
var MinimumPredictionSeconds = 5;
var MaximumPredictionSeconds = 300;
var secondsSinceLastReportKey = "secondsSinceLastReport";
var displayNameKey = "displayName";
var unknownDisplayName = "UNKNOWN";
var JsonPackage = /** @class */ (function (_super) {
    __extends(JsonPackage, _super);
    function JsonPackage() {
        return _super !== null && _super.apply(this, arguments) || this;
    }
    return JsonPackage;
}(Map));
var TrafficResponsePackage = /** @class */ (function (_super) {
    __extends(TrafficResponsePackage, _super);
    function TrafficResponsePackage() {
        return _super !== null && _super.apply(this, arguments) || this;
    }
    return TrafficResponsePackage;
}(Map));
var trafficCache = new Map();
var trackHistories = {};
var lastWebsocketReportTime = 0;
var WebSocketClient;
/**
 * Get the number of seconds since the given time.
 *
 * @param {number} lastTime The time we want to get the time since.
 * @returns {number} The number of seconds between NOW and the given time.
 */
function getSecondsSince(lastTime) {
    if (lastTime == null) {
        return 0.0;
    }
    return (Date.now() - lastTime) / 1000;
}
function hasGpsKeys(inReport) {
    return inReport != null
        && inReport[latitudeKey] != null
        && inReport[longitudeKey] != null;
}
function isReliableReport(inReport) {
    return inReport != null
        && inReport[trafficReliableKey] != null
        && inReport[trafficReliableKey];
}
function containsKeyAndValueIsNonNull(inReport, requiredKeyName) {
    return (requiredKeyName in inReport) && (inReport[requiredKeyName] != null);
}
function containsRequiredKeysToBeReliable(inReport) {
    var requiredKeys = [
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
    var requiredKeysAreNonNull = true;
    requiredKeys.forEach(function (requiredKeyName) {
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
function isReliableTraffic(inReport) {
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
function getDisplayName(trafficReport) {
    var _a, _b, _c;
    if (trafficReport == null) {
        return unknownDisplayName;
    }
    return (_c = (_b = (_a = trafficReport[tailNumberKey]) !== null && _a !== void 0 ? _a : trafficReport[registrationNumberKey].toString()) !== null && _b !== void 0 ? _b : trafficReport[icaoAddressKey].toString()) !== null && _c !== void 0 ? _c : unknownDisplayName;
}
function isRequestInvalid(req) {
    return (req == null || req.params == null || req.params.id == null);
}
function getTrafficResponseSubPackage(icaoAddress) {
    var secondsSince = 0;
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
function reportTraffic(report) {
    try {
        if (report == null) {
            return;
        }
        var icaoAddress_1 = report[icaoAddressKey].toString();
        // Create the entry if it is not already there.
        if (trafficCache[icaoAddress_1] == null) {
            trafficCache[icaoAddress_1] = report;
            //console.debug(`TRAFFIC:${Date.now().toLocaleString()}: Adding ${icaoAddress}`);
        }
        else {
            // Now go and perform the painful merge
            Object.keys(report).forEach(function (key) {
                trafficCache[icaoAddress_1][key] = report[key];
            });
        }
        lastWebsocketReportTime = Date.now();
        trafficCache[icaoAddress_1][secondsSinceLastReportKey] = lastWebsocketReportTime;
        recordTrackSample(icaoAddress_1, trafficCache[icaoAddress_1], lastWebsocketReportTime);
    }
    catch (e) {
        console.error("Issue merging report into cache:" + e);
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
function recordTrackSample(icaoAddress, mergedReport, time) {
    if (!isNumber(mergedReport[trackKey]) || !hasGpsKeys(mergedReport)) {
        return;
    }
    if (trackHistories[icaoAddress] == null) {
        trackHistories[icaoAddress] = new track_history_1.TrackHistory();
    }
    trackHistories[icaoAddress].addSample(time, mergedReport[trackKey], mergedReport[latitudeKey], mergedReport[longitudeKey]);
}
function isNumber(value) {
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
function getRequestedPredictionSeconds(req) {
    var _a;
    var requested = Number((_a = req === null || req === void 0 ? void 0 : req.query) === null || _a === void 0 ? void 0 : _a.predictSeconds);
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
function getTurnRateDegreesPerSecond(icaoAddress, sourceTraffic) {
    var history = trackHistories[icaoAddress];
    var estimatedTurnRate = history != null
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
function canPredictPath(sourceTraffic) {
    var isAirborne = !sourceTraffic[onGroundKey];
    var hasTrack = isNumber(sourceTraffic[trackKey]);
    var hasSpeed = sourceTraffic[speedValidKey] !== false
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
function getPrediction(icaoAddress, sourceTraffic, altitude, secondsAhead) {
    if (!canPredictPath(sourceTraffic)) {
        return null;
    }
    return flight_path_prediction_1.predictFlightPath({
        latitude: sourceTraffic[latitudeKey],
        longitude: sourceTraffic[longitudeKey],
        altitude: altitude,
        track: sourceTraffic[trackKey],
        speedKnots: sourceTraffic[speedKey],
        verticalSpeedFeetPerMinute: isNumber(sourceTraffic[verticalSpeedKey]) ? sourceTraffic[verticalSpeedKey] : 0,
        turnRateDegreesPerSecond: getTurnRateDegreesPerSecond(icaoAddress, sourceTraffic)
    }, secondsAhead);
}
/**
 * Static class to package up the traffic client, websocket
 * helpers, and all of the other fun stuff to get the code
 * running nicely.
 *
 * @export
 * @class TrafficClient
 */
var TrafficClient = /** @class */ (function () {
    function TrafficClient() {
    }
    /**
     * Looks at all of the existing traffic reports and then
     * prunes out anything that is old and should not be shown.
     *
     * @static
     * @memberof TrafficClient
     */
    TrafficClient.garbageCollectTraffic = function () {
        var keptCount = 0;
        var purgedCount = 0;
        var newTrafficReport = new Map();
        Object.keys(trafficCache).forEach(function (icaoCode) {
            var secondsSinceLastReport = getSecondsSince(trafficCache[icaoCode][secondsSinceLastReportKey]);
            if (secondsSinceLastReport > SecondsToPurgeReport) {
                ++purgedCount;
            }
            else {
                newTrafficReport[icaoCode] = trafficCache[icaoCode];
                ++keptCount;
            }
        });
        trafficCache = newTrafficReport;
        var now = Date.now();
        var keptHistories = {};
        Object.keys(trackHistories).forEach(function (icaoCode) {
            if (icaoCode in trafficCache) {
                trackHistories[icaoCode].prune(now);
                keptHistories[icaoCode] = trackHistories[icaoCode];
            }
        });
        trackHistories = keptHistories;
        //console.debug(`TRAFFIC:GC: Kept ${keptCount}, purged ${purgedCount}`);
    };
    /**
     * Triggers the websocket to be torn down and then rebuilt.
     *
     * @static
     * @memberof TrafficClient
     */
    TrafficClient.resetWebSocketClient = function () {
        this.createWebSocketClient();
    };
    /**
     * Creates a new websocket. Sets up all of the callbacks
     * so traffic reports and error handling are performed.
     *
     * @static
     * @returns {WebSocket}
     * @memberof TrafficClient
     */
    TrafficClient.createWebSocketClient = function () {
        if (WebSocketClient != null) {
            WebSocketClient.close();
        }
        WebSocketClient = new WebSocket("ws://" + StratuxAddress + "/traffic");
        WebSocketClient.onopen = function () {
            console.log("Traffic Socket open");
            lastWebsocketReportTime = Date.now();
        };
        WebSocketClient.onerror = function (error) {
            console.error("TRAFFIC ERROR:" + error.message);
        };
        WebSocketClient.onmessage = function (message) {
            try {
                var json = JSON.parse(message.data.toString());
                reportTraffic(json);
            }
            catch (e) {
                console.log(e + ": Error handling traffic report:", message.data);
            }
        };
    };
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
    TrafficClient.checkWebSocket = function () {
        if (WebSocketClient == null ||
            getSecondsSince(lastWebsocketReportTime) > WebSocketTimeoutSeconds) {
            TrafficClient.createWebSocketClient();
        }
    };
    /**
     * Returns a dictionary that will become the JSON status of the service and the web socket.
     *
     * @private
     * @returns {*}
     * @memberof RestServer
     */
    TrafficClient.getServiceStatusResponseBody = function (req) {
        return {
            socketStatus: WebSocketClient != null ? WebSocketClient.readyState : 0,
            socketTimeSinceLastTraffic: getSecondsSince(lastWebsocketReportTime),
            trackedTrafficCount: Object.keys(trafficCache).length
        };
    };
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
    TrafficClient.getTrafficOverviewResponseBody = function (req) {
        var response = new Map();
        Object.keys(trafficCache).forEach(function (icaoCode) {
            response[icaoCode] = getTrafficResponseSubPackage(icaoCode);
        });
        return response;
    };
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
    TrafficClient.getTrafficFullResponseBody = function (req) {
        return trafficCache;
    };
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
    TrafficClient.getTrafficReliableResponseBody = function (req) {
        var outReliableTraffic = new Map();
        var predictionSeconds = getRequestedPredictionSeconds(req);
        Object.keys(trafficCache).forEach(function (icaoCode) {
            if (isReliableTraffic(trafficCache[icaoCode])) {
                var displayValue = getDisplayName(trafficCache[icaoCode]);
                var gnsDelta = 0;
                var sourceTraffic = trafficCache[icaoCode];
                if (sourceTraffic != undefined && sourceTraffic != null) {
                    if (gnsDeltaKey in sourceTraffic) {
                        var sourceTrafficGns = sourceTraffic[gnsDeltaKey];
                        if (sourceTrafficGns != undefined && sourceTrafficGns != null) {
                            gnsDelta = sourceTrafficGns;
                        }
                    }
                    outReliableTraffic[icaoCode] = new Map();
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
                    outReliableTraffic[icaoCode][predictionKey] = getPrediction(icaoCode, sourceTraffic, outReliableTraffic[icaoCode][altitudeKey], predictionSeconds);
                }
            }
        });
        return outReliableTraffic;
    };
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
    TrafficClient.getTrafficDetailsResponseBody = function (req) {
        return isRequestInvalid(req)
            ? {}
            : getCachedItemFromValidRequest(req);
    };
    return TrafficClient;
}());
exports.TrafficClient = TrafficClient;
/**
 * Given a request, attempt to retrieve it from the cache.
 *
 * @param {{ params: { id: string; }; }} req The request that needs the cached item
 * @returns Any item found in the cache, otherwise a list of items in the cache.
 */
function getCachedItemFromValidRequest(req) {
    var _a;
    var cachedItem = null;
    try {
        var key = Number((_a = req === null || req === void 0 ? void 0 : req.params) === null || _a === void 0 ? void 0 : _a.id);
        cachedItem = trafficCache[key];
    }
    catch (_b) {
        cachedItem = Object.keys(trafficCache);
    }
    return cachedItem;
}
setInterval(TrafficClient.garbageCollectTraffic, SecondsToRunTrafficGarbageCollection * 1000);
setInterval(TrafficClient.checkWebSocket, SecondsToCheckSocketClient * 1000);
//# sourceMappingURL=traffic-client.js.map