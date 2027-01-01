const fs = require("fs");
const path = require("path");
const vm = require("vm");
const ctx = { console, globalThis: {} };
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "parse.js"), "utf8"), ctx);
const P = ctx.AutoQAParse;
let failed = 0;
function eq(name, a, b) {
  if (a !== b) {
    failed++;
    console.error("FAIL", name, "got", a, "expected", b);
  } else console.log("ok", name);
}

eq("cwc alias", P.matchProject("multicam plus cwc").project, "Business CWC");
eq("mc+cwc", P.matchProject("MC+CWC").project, "Business CWC");
eq("multicam", P.matchProject("Business Multicam").project, "Multicam");
eq("mono", P.matchProject("Mono").project, "Mono");
eq("ego", P.matchProject("ego-exo").project, "Ego Exo");
eq("home", P.matchProject("Home External").project, "Home External");
eq("bakugo", P.matchProject("Bakugo").project, "Bakugo");
eq("business only", P.matchProject("business").businessOnly, true);
eq("p0 children", P.matchP0("children in frame", "Multicam"), "Children in Frame");
eq("p0 all reasons", P.matchP0("all reasons / not sure", "Mono"), "All reasons / not sure");
eq("home p0 list", P.p0For("home")[0], "Fake Task");
eq("business p0 first", P.p0For("business")[0], "Wrist Camera Palm Not Visible");
eq("cmd repeat", P.detectCommand("ulitin"), "repeat");
eq("cmd ticket", P.detectCommand("gumawa ng ticket"), "ticket");
eq("cmd end", P.detectCommand("salamat, tapos na"), "end");
eq("cmd tagalog tayo", P.detectCommand("Tagalog tayo"), "tagalog");
eq("cmd english please", P.detectCommand("English please"), "english");
eq("lang tl", P.detectLanguage("kailangan ba ng timestamp"), "tl-en");
eq("lang tl only", P.detectLanguage("kailangan ba"), "tl");
eq("slots both", P.parseSlots("Mono, children in frame, do I need a timestamp?", "").project, "Mono");
eq("slots p0", P.parseSlots("Mono, children in frame, do I need a timestamp?", "").p0, "Children in Frame");
if (failed) {
  console.error(failed + " failed");
  process.exit(1);
}
console.log("all parse tests passed");
