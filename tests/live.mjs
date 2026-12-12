// Checks the adapter against real Glances servers: node tests/live.mjs <base-url>...
// (a v4 and a v5 server, e.g. started from throwaway venvs: see README, "Development").
// Asks for every section the widget can show, normalizes it, and checks the keys the widget reads.
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const G = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(here, "../package/contents/ui/Glances.js"), "utf8").replace(/^\.pragma library.*$/m, ""), G);

const getJson = async (url, cb) => {
    try {
        const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
        cb(r.status, await r.json().catch(() => null));
    } catch {
        cb(0, null);
    }
};
const detect = (input) => new Promise(res => G.detect(G.baseUrl(input), G.versionHint(input), getJson, res));
const get = (url) => new Promise(res => getJson(url, (status, body) => res({ status, body })));

// What main.qml reads from each plugin's items (and whether the section is coloured).
const sections = [
    { name: "quicklook", views: true, keys: ["cpu", "mem", "swap"] },
    { name: "mem", views: false, keys: ["used", "total"] },
    { name: "memswap", views: false, keys: ["used", "total"] },
    { name: "load", views: true, keys: ["min1", "min5"] },
    { name: "uptime", views: false, text: true },
    { name: "system", views: false, keys: ["hostname"] },
    { name: "fs", views: true, item: ["mnt_point", "used", "size", "percent"] },
    { name: "diskio", views: false, item: ["disk_name", "read_bytes_rate_per_sec", "write_bytes_rate_per_sec"] },
    { name: "network", views: false, item: ["interface_name", "bytes_recv_rate_per_sec", "bytes_sent_rate_per_sec"] },
    { name: "sensors", views: true, item: ["label", "value", "unit", "type"] },
    { name: "gpu", views: false, item: ["name", "proc", "temperature"], optional: true },
    { name: "amps", views: false, item: ["name", "result", "count"], optional: true },
];

let failed = 0;
const bad = (msg) => { failed++; console.log("  FAIL", msg); };

for (const input of process.argv.slice(2)) {
    const version = await detect(input);
    console.log(`${input}: API v${version || "?"}`);
    if (!version) { bad("no Glances API v4 or v5 found"); continue; }
    const base = G.apiRoot(G.baseUrl(input), version);
    for (const s of sections) {
        for (const p of JSON.parse(JSON.stringify(G.paths(version, [s])))) {
            const { status, body } = await get(`${base}/${p}`);
            if (status !== 200) { if (!s.optional) bad(`${p}: HTTP ${status}`); continue; }
            const out = JSON.parse(JSON.stringify(G.normalize(version, p, body)));
            const data = out[p];
            if (p.endsWith("/views")) {
                if (typeof data !== "object") bad(`${p}: views not an object`);
            } else if (s.text) {
                if (typeof data !== "string") bad(`${p}: not text (${typeof data})`);
            } else if (s.item) {
                if (!Array.isArray(data)) { bad(`${p}: not a list`); continue; }
                for (const k of s.item) if (data.length && !(k in data[0])) bad(`${p}: items lack ${k}`);
            } else {
                for (const k of s.keys) if (!(k in data)) bad(`${p}: lacks ${k}`);
            }
            if (version === 5 && s.views) {
                const v = out[`${p}/views`];
                if (v === undefined) bad(`${p}: no derived views`);
            }
        }
    }
    const q = JSON.parse(JSON.stringify(G.normalize(version, "quicklook", (await get(`${base}/quicklook`)).body)));
    const dec = version === 5 ? q["quicklook/views"].cpu : (await get(`${base}/quicklook/views`)).body.cpu;
    console.log(`  cpu decoration: ${dec && dec.decoration}`);
}
console.log(failed ? `${failed} failure(s)` : "all good");
process.exit(failed ? 1 : 0);
