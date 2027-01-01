// Run from frontend with Node 22. The result ships in the offline search bundle.
// Adapted from OpenNGC, Mattia Verga and contributors (CC BY-SA 4.0).
// https://creativecommons.org/licenses/by-sa/4.0/
import { writeFileSync } from "node:fs";
const revision = "d839b002484f4de9b3c3ead060df2bf12bc1e072";
const source = "https://github.com/mattiaverga/OpenNGC/tree/" + revision;
const format = value => value.replace(/^([a-z]+)0*(\d+)/i, "$1 $2");
function degrees(text, scale) {
  if (!text) return null;
  const [d, m, s] = text.replace(/^[+-]/, "").split(":").map(Number);
  const value = (text.startsWith("-") ? -1 : 1) * (d + m / 60 + s / 3600) * scale;
  if (!Number.isFinite(value)) throw Error(text);
  return +value.toFixed(6);
}

function project(files) {
  const objects = new Map(), duplicates = [];
  for (const file of files) {
    for (const line of file.trim().split(/\r?\n/).slice(1)) {
      const fields = line.split(";");
      const [raw, type, ra, dec] = fields;
      const [m, ngc, ic, , identifiers, names] = fields.slice(23);
      if (raw === "M102") continue; // disputed; see the explicit choice in deepSkyNames
      const id = format(raw);
      if (type === "Dup") {
        duplicates.push([id, format(ngc ? "NGC" + ngc : "IC" + ic)]);
        continue;
      }
      const aliases = new Set([
        m ? "M " + Number(m) : "",
        ...identifiers.split(",").filter(s => /^(?:C|LBN|PGC|UGC|Mel|Sh2|B|LDN|SH 2) /i.test(s)),
        ...names.split(","),
      ]);
      aliases.delete("");
      aliases.delete(id);
      objects.set(id, [id, degrees(ra, 15), degrees(dec, 1), type, [...aliases]]);
    }
  }
  for (const [alias, id] of duplicates) {
    if (!objects.has(id)) throw Error(alias + " => " + id);
    objects.get(id)[4].unshift(alias);
  }
  const rows = [...objects.values()].map(([id,ra,dec,type,names]) =>
    JSON.stringify([id,ra,dec,type,names.join("|")]));
  return '{"source":"' + source + '","credit":"Mattia Verga & OpenNGC contributors, adapted coordinates and cross-identifications, CC BY-SA 4.0","rows":[\n' +
    rows.join(",\n") + "\n]}\n";
}

const files = await Promise.all(["NGC", "addendum"].map(async name => {
  const url = "https://raw.githubusercontent.com/mattiaverga/OpenNGC/" + revision + "/database_files/" + name + ".csv";
  const response = await fetch(url);
  if (!response.ok) throw Error(url);
  return response.text();
}));
writeFileSync(new URL("../data/openngc-search.json", import.meta.url), project(files));
