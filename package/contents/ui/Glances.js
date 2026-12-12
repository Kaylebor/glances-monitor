.pragma library

// The one place that knows how Glances REST API v4 and v5 differ. The widget is written against
// the v4 shapes; for a v5 server `normalize` rewrites each answer into them, so nothing else
// needs to know which version it talks to.
//
//   v4: plain arrays for list plugins; severity from a separate "<plugin>/views" call ("decoration").
//   v5: lists wrapped as {"data": [...]}; severity inside each answer ("_levels"); no /views;
//       network and disk I/O counters are already per-second rates; uptime is {"seconds": n}.
//
// Tested in tests/ (node --test tests/); the file is also loaded by QML, hence no exports.

// Probe order when the URL says nothing: newest first.
var SUPPORTED = [5, 4];

// "http://host:61208/api/4/" -> "http://host:61208"
function baseUrl(input) {
    return String(input).trim().replace(/\/+$/, "").replace(/\/api\/\d+$/, "");
}

// The version typed in the URL (0 if none). Only a hint: the server decides.
function versionHint(input) {
    var m = String(input).trim().replace(/\/+$/, "").match(/\/api\/(\d+)$/);
    return m ? Number(m[1]) : 0;
}

function apiRoot(base, version) {
    return base + "/api/" + version;
}

// GET url, then callback(httpStatus, parsedBody); status 0 = no answer, body null = not JSON.
// Needs QML's XMLHttpRequest, so it is not covered by the Node tests (they pass detect a fake).
function fetchJson(url, callback) {
    var xhr = new XMLHttpRequest();
    xhr.onreadystatechange = function () {
        if (xhr.readyState !== XMLHttpRequest.DONE) {
            return;
        }
        var body = null;
        try {
            body = JSON.parse(xhr.responseText);
        } catch (e) {
            body = null;
        }
        callback(xhr.status, body);
    };
    xhr.open("GET", url);
    xhr.send();
}

// Finds which API version the server speaks: the hinted one first, then the others.
// getJson(url, cb) calls cb(httpStatus, parsedBody); status 0 means no answer.
// Calls done(version), or done(0) if the server answers on none.
function detect(base, hint, getJson, done) {
    var order = SUPPORTED.slice();
    if (hint && order.indexOf(hint) !== -1) {
        order = [hint].concat(order.filter(function (v) { return v !== hint; }));
    }
    var next = function (i) {
        if (i >= order.length) {
            done(0);
            return;
        }
        getJson(apiRoot(base, order[i]) + "/pluginslist", function (status) {
            if (status === 200) {
                done(order[i]);
            } else {
                next(i + 1);
            }
        });
    };
    next(0);
}

// endpoints: [{name, views}]; views = the section colours itself from Glances' alert levels.
// Returns the request paths. Only v4 has a separate /views call.
function paths(version, endpoints) {
    var out = [];
    endpoints.forEach(function (e) {
        out.push(e.name);
        if (e.views && version === 4) {
            out.push(e.name + "/views");
        }
    });
    return out;
}

// What the widget gets from one answer: an object {key: value} to merge into its data, where the
// keys are the request path and, for v5, "<path>/views" rebuilt from the answer's _levels.
function normalize(version, path, raw) {
    var out = {};
    if (version !== 5) {
        out[path] = raw;
        return out;
    }
    if (path === "uptime" && raw && typeof raw === "object") {
        out[path] = uptimeText(raw.seconds);
        return out;
    }
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
        out[path] = raw;
        return out;
    }
    var data = Array.isArray(raw.data) ? raw.data.map(function (item) { return withRates(path, item); }) : raw;
    out[path] = data;
    out[path + "/views"] = viewsFromLevels(path, raw._levels);
    return out;
}

// v5 reports network and disk counters as rates under the plain names; v4's widget reads *_rate_per_sec.
function withRates(path, item) {
    var fields = path === "network" ? ["bytes_recv", "bytes_sent"]
        : path === "diskio" ? ["read_bytes", "write_bytes"] : [];
    if (fields.length === 0) {
        return item;
    }
    var copy = {};
    Object.keys(item).forEach(function (k) { copy[k] = item[k]; });
    fields.forEach(function (f) {
        if (!(f + "_rate_per_sec" in copy)) {
            copy[f + "_rate_per_sec"] = item[f];
        }
    });
    return copy;
}

var DECORATIONS = { ok: "OK", careful: "CAREFUL", warning: "WARNING", critical: "CRITICAL" };

function decoration(level) {
    return DECORATIONS[level] || "DEFAULT";
}

// {cpu: {level: "ok"}} -> {cpu: {decoration: "OK"}}, at any depth (list plugins nest one level:
// {"/": {percent: {level}}}). A file system's usage is coloured under "used" in v4 and under
// "percent" in v5; the widget reads "used".
function viewsFromLevels(path, levels) {
    var convert = function (node) {
        var out = {};
        Object.keys(node).forEach(function (k) {
            var v = node[k];
            if (v === null || typeof v !== "object") {
                return;
            }
            out[k] = "level" in v ? { decoration: decoration(v.level) } : convert(v);
        });
        return out;
    };
    var views = levels && typeof levels === "object" ? convert(levels) : {};
    if (path === "fs") {
        Object.keys(views).forEach(function (mnt) {
            if (views[mnt].percent) {
                views[mnt].used = views[mnt].percent;
            }
        });
    }
    return views;
}

// Same text v4 gives: "14:05:38", "1 day, 1:01:01", "2 days, 0:00:59".
function uptimeText(seconds) {
    var s = Math.max(0, Math.floor(Number(seconds) || 0));
    var days = Math.floor(s / 86400);
    var h = Math.floor((s % 86400) / 3600);
    var m = Math.floor((s % 3600) / 60);
    var sec = s % 60;
    var pad = function (n) { return (n < 10 ? "0" : "") + n; };
    var clock = h + ":" + pad(m) + ":" + pad(sec);
    return days > 0 ? days + (days === 1 ? " day, " : " days, ") + clock : clock;
}
