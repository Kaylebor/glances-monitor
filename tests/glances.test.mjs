// Tests for package/contents/ui/Glances.js, the one place that knows the differences between the
// Glances REST API v4 and v5. Run: node --test tests/
//
// Glances.js is a QML library (it starts with ".pragma library"), which Node cannot parse, so the
// directive line is dropped and the rest runs in a vm context.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(here, "../package/contents/ui/Glances.js"), "utf8").replace(/^\.pragma library.*$/m, "");
const G = vm.createContext({});
vm.runInContext(src, G);

// Objects made inside the vm context have another Object.prototype; compare plain copies.
const plain = x => JSON.parse(JSON.stringify(x));
const T = { normalize: (...a) => plain(G.normalize(...a)), paths: (...a) => plain(G.paths(...a)) };

const fixture = (v, name) => JSON.parse(fs.readFileSync(path.join(here, "fixtures", `v${v}`, `${name}.json`), "utf8"));

// ---------- URL handling ----------

test("baseUrl drops a trailing /api/N and slashes, whatever N is", () => {
    assert.equal(G.baseUrl("http://h:61208"), "http://h:61208");
    assert.equal(G.baseUrl("http://h:61208/"), "http://h:61208");
    assert.equal(G.baseUrl("http://h:61208/api/4"), "http://h:61208");
    assert.equal(G.baseUrl("http://h:61208/api/5/"), "http://h:61208");
    assert.equal(G.baseUrl("  http://h:61208/api/4  "), "http://h:61208");
    assert.equal(G.baseUrl("http://h/glances/api/4"), "http://h/glances");
});

test("versionHint reads the version the user typed, 0 when there is none", () => {
    assert.equal(G.versionHint("http://h:61208/api/4"), 4);
    assert.equal(G.versionHint("http://h:61208/api/5/"), 5);
    assert.equal(G.versionHint("http://h:61208"), 0);
});

test("apiRoot joins base and version", () => {
    assert.equal(G.apiRoot("http://h:61208", 5), "http://h:61208/api/5");
});

// ---------- detection ----------

// A fake server: serves /api/<v>/pluginslist for the versions it speaks, 404 otherwise.
function fakeServer(versions, down = false) {
    const asked = [];
    const getJson = (url, cb) => {
        asked.push(url);
        if (down) {
            return cb(0, null);
        }
        const m = url.match(/^http:\/\/h:61208\/api\/(\d+)\/pluginslist$/);
        if (m && versions.includes(Number(m[1]))) {
            return cb(200, ["cpu", "mem"]);
        }
        cb(404, { detail: "Not Found" });
    };
    return { getJson, asked };
}

function detect(server, input) {
    let got;
    G.detect(G.baseUrl(input), G.versionHint(input), server.getJson, v => (got = v));
    return got;
}

test("detect finds v5 on a v5 server and v4 on a v4 server, with or without a hint", () => {
    assert.equal(detect(fakeServer([5]), "http://h:61208"), 5);
    assert.equal(detect(fakeServer([4]), "http://h:61208"), 4);
    assert.equal(detect(fakeServer([5]), "http://h:61208/api/4"), 5); // the saved config of a server that was upgraded
    assert.equal(detect(fakeServer([4]), "http://h:61208/api/5"), 4);
});

test("detect tries the hinted version first, then the newest", () => {
    const s = fakeServer([4]);
    detect(s, "http://h:61208/api/4");
    assert.deepEqual(s.asked, ["http://h:61208/api/4/pluginslist"]);
    const t = fakeServer([4]);
    detect(t, "http://h:61208");
    assert.deepEqual(t.asked, ["http://h:61208/api/5/pluginslist", "http://h:61208/api/4/pluginslist"]);
});

test("detect gives 0 when the server is down or speaks neither version", () => {
    assert.equal(detect(fakeServer([], true), "http://h:61208"), 0);
    assert.equal(detect(fakeServer([3]), "http://h:61208"), 0);
});

// ---------- which endpoints to ask for ----------

const wanted = [{ name: "mem", views: false }, { name: "load", views: true }, { name: "fs", views: true }];

test("v4 also asks for /views where a section colours itself; v5 never does", () => {
    assert.deepEqual(T.paths(4, wanted), ["mem", "load", "load/views", "fs", "fs/views"]);
    assert.deepEqual(T.paths(5, wanted), ["mem", "load", "fs"]);
});

// ---------- v4 passes through ----------

test("normalize leaves v4 answers as they are", () => {
    for (const name of ["fs", "diskio", "network", "sensors", "gpu", "amps", "mem", "load"]) {
        const raw = fixture(4, name);
        assert.deepEqual(T.normalize(4, name, raw), { [name]: raw }, name);
    }
    const views = fixture(4, "load_views");
    assert.deepEqual(T.normalize(4, "load/views", views), { "load/views": views });
});

// ---------- v5 becomes the v4 shape ----------

test("v5 lists lose their {data} wrapper", () => {
    for (const name of ["fs", "diskio", "network", "sensors", "gpu", "containers", "amps"]) {
        const raw = fixture(5, name);
        const out = T.normalize(5, name, raw);
        assert.ok(Array.isArray(out[name]), `${name} is a list`);
        assert.deepEqual(out[name].length, raw.data.length, name);
    }
});

test("v5 file systems and sensors keep the fields the widget reads", () => {
    const fsList = T.normalize(5, "fs", fixture(5, "fs")).fs;
    for (const f of fsList) {
        for (const k of ["mnt_point", "used", "size", "percent"]) {
            assert.ok(k in f, `fs.${k}`);
        }
    }
    const s = T.normalize(5, "sensors", fixture(5, "sensors")).sensors[0];
    for (const k of ["label", "value", "unit", "type"]) {
        assert.ok(k in s, `sensors.${k}`);
    }
});

test("v5 network and disk I/O get the *_rate_per_sec fields v4 has (v5's plain counters are already rates)", () => {
    const raw = fixture(5, "network");
    const n = T.normalize(5, "network", raw).network[0];
    assert.equal(n.bytes_recv_rate_per_sec, raw.data[0].bytes_recv);
    assert.equal(n.bytes_sent_rate_per_sec, raw.data[0].bytes_sent);
    const rawD = fixture(5, "diskio");
    const d = T.normalize(5, "diskio", rawD).diskio[0];
    assert.equal(d.read_bytes_rate_per_sec, rawD.data[0].read_bytes);
    assert.equal(d.write_bytes_rate_per_sec, rawD.data[0].write_bytes);
});

test("v5 amps and gpu keep their fields", () => {
    const a = T.normalize(5, "amps", fixture(5, "amps")).amps[0];
    for (const k of ["name", "result", "count", "countmin", "countmax"]) {
        assert.ok(k in a, `amps.${k}`);
    }
    const g = T.normalize(5, "gpu", fixture(5, "gpu")).gpu[0];
    for (const k of ["name", "proc", "temperature"]) {
        assert.ok(k in g, `gpu.${k}`);
    }
});

test("v5 uptime becomes the text v4 gives", () => {
    assert.equal(T.normalize(5, "uptime", { seconds: 50737 }).uptime, "14:05:37");
    assert.equal(T.normalize(5, "uptime", { seconds: 3 }).uptime, "0:00:03");
    assert.equal(T.normalize(5, "uptime", { seconds: 90061 }).uptime, "1 day, 1:01:01");
    assert.equal(T.normalize(5, "uptime", { seconds: 2 * 86400 + 59 }).uptime, "2 days, 0:00:59");
    assert.equal(T.normalize(4, "uptime", "14:05:38").uptime, "14:05:38");
});

// ---------- severity ----------

test("v5 _levels become the decorations v4's /views give", () => {
    const q = T.normalize(5, "quicklook", { cpu: 90, _levels: { cpu: { level: "critical", prominent: false }, mem: { level: "ok" }, swap: { level: "careful" } } });
    assert.equal(q["quicklook/views"].cpu.decoration, "CRITICAL");
    assert.equal(q["quicklook/views"].mem.decoration, "OK");
    assert.equal(q["quicklook/views"].swap.decoration, "CAREFUL");
    const l = T.normalize(5, "load", { min5: 2, _levels: { min5: { level: "warning" } } });
    assert.equal(l["load/views"].min5.decoration, "WARNING");
});

test("an unknown or missing level is DEFAULT, and a response without levels gives empty views", () => {
    const q = T.normalize(5, "quicklook", { cpu: 1, _levels: { cpu: { level: "banana" } } });
    assert.equal(q["quicklook/views"].cpu.decoration, "DEFAULT");
    assert.deepEqual(T.normalize(5, "mem", { used: 1 })["mem/views"], {});
});

test("v5 file system usage is coloured under 'used', as v4 does; sensors under 'value'", () => {
    const f = T.normalize(5, "fs", fixture(5, "fs"));
    const mnt = fixture(5, "fs").data[0].mnt_point;
    assert.equal(f["fs/views"][mnt].used.decoration, "CAREFUL");
    const s = T.normalize(5, "sensors", {
        data: [{ label: "CPU", value: 99, unit: "C", type: "temperature_core" }],
        _levels: { CPU: { value: { level: "critical" } } },
    });
    assert.equal(s["sensors/views"].CPU.value.decoration, "CRITICAL");
});

// ---------- the same widget code must work on both ----------

test("after normalizing, v4 and v5 answers for each plugin offer the same keys the widget reads", () => {
    const read = { fs: ["mnt_point", "used", "size", "percent"], diskio: ["disk_name", "read_bytes_rate_per_sec", "write_bytes_rate_per_sec"],
        network: ["interface_name", "bytes_recv_rate_per_sec", "bytes_sent_rate_per_sec"], sensors: ["label", "value", "unit", "type"],
        gpu: ["name", "proc", "temperature"], amps: ["name", "result", "count"] };
    for (const [name, keys] of Object.entries(read)) {
        for (const v of [4, 5]) {
            const item = T.normalize(v, name, fixture(v, name))[name][0];
            for (const k of keys) {
                assert.ok(k in item, `v${v} ${name}.${k}`);
            }
        }
    }
});
