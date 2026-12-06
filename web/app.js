(function () {
  const state = {
    region: "boston",
    mode: "parent",
    filters: new Set(),
    query: "",
    selected: null,
    asthma: false,
    alerts: new Set(),
    serverDrafts: {},
    letterDraft: null,
    voices: { "BPS-107": 8, "BPS-124": 7, "BPS-055": 6, "BPS-123": 6, "BPS-037": 5 },
    added: new Set(),
    status: {},
    work: {},
    signed: null,
    feedback: {},
    audit: [],
    letterKind: null,
    childSchool: "",
    mySchool: "",
    scope: { parent: [], school: [] },
    scopeDraft: [],
    showOthers: false,
    hidePanel: false,
    banner: ""
  };
  try { state.asthma = localStorage.getItem("hs-asthma") === "1"; } catch (e) { /* private mode */ }
  let hadSavedRole = false;
  try {
    const role = localStorage.getItem("hs-role");
    if (role === "parent" || role === "school" || role === "admin" || role === "builder") {
      state.mode = role;
      hadSavedRole = true;
    }
    state.childSchool = localStorage.getItem("hs-child") || "";
    state.mySchool = localStorage.getItem("hs-my-school") || "";
    const savedScope = JSON.parse(localStorage.getItem("hs-scope") || "null");
    if (savedScope && typeof savedScope === "object") {
      state.scope.parent = Array.isArray(savedScope.parent) ? savedScope.parent : [];
      state.scope.school = Array.isArray(savedScope.school) ? savedScope.school : [];
    }
  } catch (e) { /* private mode */ }
  try { state.showOthers = localStorage.getItem("hs-show-others") === "1"; } catch (e) { /* private mode */ }
  const earlyParams = new URLSearchParams(location.search);
  const earlyHash = new URLSearchParams((location.hash || "").replace(/^#/, ""));
  const earlyRole = earlyParams.get("role") || earlyHash.get("role");
  if (earlyRole === "parent" || earlyRole === "school" || earlyRole === "admin" || earlyRole === "builder") {
    state.mode = earlyRole;
    hadSavedRole = true;
  }
  if (!state.scope.parent.length && state.childSchool) state.scope.parent = [state.childSchool];
  if (!state.scope.school.length && state.mySchool) state.scope.school = [state.mySchool];

  let DATA = null;
  let T = null;
  let LIFE = { demoSchoolId: "", builderName: "Rivera HVAC", issues: [] };
  let LEARN = [];
  let REPAIRS = [];
  let CARE = [];
  let NOTICES = [];
  let map, cluster;

  function safeUrl(url) {
    const value = String(url || "").trim();
    if (!/^https?:\/\//i.test(value)) return "";
    return value;
  }
  function esc(v) {
    return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function shown(v) {
    return esc(String(v ?? "")
      .replace(/example\s*[–-]\s*verify before sending\.?\s*/gi, "")
      .replace(/\n*simulated reply \(demo\)\s*/gi, "")
      .replace(/\n*Intended recipient:[^\n]*/gi, "")
      .replace(/\bsent \(simulated\)/gi, "Sent")
      .replace(/\bgrok\b/gi, "Kindred AI Bot")
      .replace(/\bsimulated\b/gi, "sample"));
  }
  function statusLabel(status) {
    return {
      drafting: "Draft",
      sent: "Sent",
      responded: "Replied",
      assigned: "Assigned",
      in_progress: "In progress",
      done: "Done",
      researching: "Researching builders",
      builders_ready: "Builders ready",
      repair_requested: "Repair requested",
      scheduled: "Scheduled",
      open: "Open",
      pending: "Quote submitted",
      accepted: "Quote accepted",
      rejected: "Quote not accepted",
      recorded: "Recorded",
      drafted: "Draft ready",
      approved: "Approved",
      submitted: "Submitted",
      closed: "Closed",
      replied: "Replied",
      draft: "Draft"
    }[status] || "Updated";
  }
  function friendlyError(text) {
    const msg = String(text || "").trim();
    if (!msg || msg.charAt(0) === "{" || msg.charAt(0) === "[") return "That didn't go through. Please try again.";
    if (/cannot move from/i.test(msg)) return "That step isn't available yet.";
    if (/this role cannot/i.test(msg)) return "You can't make that change from this view.";
    return msg;
  }
  function roomLabel(r) {
    if (!r) return "A room";
    if (/nurse/i.test(r)) return "the nurse's office";
    if (/^room/i.test(r)) return r;
    return "Room " + r;
  }
  function schools() {
    if (!DATA) return [];
    return state.region === "boston" ? DATA.boston : DATA.boston.concat(DATA.massachusetts);
  }
  function byId(id) { return schools().find((s) => s.id === id); }
  function isClassroom(name) {
    return !/roof|bus|outdoor|outside|exterior|parking|playground|sidewalk/i.test(String(name || ""));
  }
  function tierOf(s) {
    const rooms = ((s.heat && s.heat.hotRooms) || []).filter((r) => r && isClassroom(r[0]));
    const temps = rooms.map((r) => r[1]);
    const hot = temps.filter((t) => t >= T.heat.watchF).length;
    const heatSevere = temps.filter((t) => t >= T.heat.severeRoomF).length >= T.heat.severeRoomCount || temps.some((t) => t >= T.heat.severeAnyF);
    const heatWatch = !heatSevere && hot >= 1;
    const air = s.air || {};
    const co2 = isClassroom(air.co2Room) ? (air.co2High || 0) : 0;
    const pm = air.pmHigh || 0;
    const pmFault = pm >= T.air.pm25Fault;
    const co2Fault = !!(air.fault);
    const airSevere = (co2 >= T.air.co2Severe && co2 < T.air.co2Fault) || (pm >= T.air.pm25Severe && !pmFault);
    const airWatch = !airSevere && ((co2 >= T.air.co2Watch && co2 < T.air.co2Severe) || (pm >= T.air.pm25Watch && pm < T.air.pm25Severe));
    const pct = (s.asthma && s.asthma.pctile) || 0;
    const prev = (s.asthma && s.asthma.prev) || 0;
    const asthmaSevere = pct >= T.asthma.severePercentile && (hot >= 1 || heatSevere || airWatch || airSevere);
    const asthmaWatch = !asthmaSevere && !!s.asthma && prev > T.stateAsthmaAverage;
    let waterSevere = false;
    let waterWatch = false;
    if (s.water) {
      const lead = s.water.leadPpb;
      if (typeof lead === "number" && lead >= T.water.leadActionPpb) waterSevere = true;
      else if (s.water.state === "issue" || s.water.state === "gap") waterWatch = true;
      else if (s.water.sampleDate) {
        const age = (Date.parse(T.referenceDate) - Date.parse(s.water.sampleDate)) / 86400000;
        if (age > T.water.staleDays) waterWatch = true;
      }
    }
    const data = !!((s.dataNotes && s.dataNotes.length) || co2Fault || pmFault);
    const severeKinds = [];
    if (heatSevere) severeKinds.push("heat");
    if (airSevere) severeKinds.push("air");
    if (asthmaSevere) severeKinds.push("asthma");
    if (waterSevere) severeKinds.push("water");
    let tier = "green";
    if (severeKinds.length) tier = "severe";
    else if (heatWatch || airWatch || asthmaWatch || waterWatch || data) tier = "yellow";
    return { tier, severeKinds, heatSevere, heatWatch, airSevere, airWatch, asthmaSevere, asthmaWatch, waterSevere, waterWatch, data, pmFault };
  }
  function flagsOf(s) {
    const t = tierOf(s);
    const f = [];
    if (t.heatSevere || t.heatWatch) f.push("heat");
    if (t.airSevere || t.airWatch) f.push("air");
    if (t.asthmaSevere || t.asthmaWatch) f.push("asthma");
    if (t.waterSevere || t.waterWatch) f.push("water");
    if (t.data) f.push("data");
    return f;
  }
  function visible(s) {
    if (!state.filters.size) return true;
    return flagsOf(s).some((i) => state.filters.has(i));
  }
  function voiceCount(id) { return state.voices[id] || 0; }
  function listStatus(id) {
    const own = state.status[id];
    if (own === "fixed") return "fixed";
    if (state.signed && voiceCount(id) >= 5) return "signed off";
    if (voiceCount(id) >= 5) return "on committee list";
    if (own === "submitted" || state.added.has(id) || voiceCount(id) > 0) return "submitted";
    return "";
  }
  function log(text) { state.audit.unshift(text); }

  function alertCopy(s) {
    const bits = [];
    const rooms = (s.heat && s.heat.hotRooms) || [];
    const classroom = rooms.find((r) => !/nurse/i.test(r[0])) || rooms[0];
    if (classroom) bits.push(roomLabel(classroom[0]) + " hit " + Math.round(classroom[1]) + "°F today.");
    if (s.air && s.air.co2High >= T.air.co2Watch && s.air.co2High < T.air.co2Fault) bits.push(roomLabel(s.air.co2Room) + " reached " + Math.round(s.air.co2High) + " ppm CO2.");
    if (s.air && s.air.fault) bits.push("A CO2 sensor in " + roomLabel(s.air.fault.room) + " reported a number that cannot be real.");
    const tier = tierOf(s);
    if (tier.waterSevere) bits.push("A fountain here is at or above the 15 µg/L lead action level.");
    else if (tier.waterWatch) bits.push("A fountain needs a look, or the water test is old or missing.");
    if (tier.asthmaSevere) bits.push(s.asthma.prev + "% of students in the nurse file have asthma, and the building also has an air or heat problem.");
    else if (s.asthma && s.asthma.prev > T.stateAsthmaAverage) bits.push(s.asthma.prev + "% of students in the nurse file have asthma, above the state average of " + T.stateAsthmaAverage + "%.");
    const heads = (T.wording && T.wording.headsUp) || (state.asthma ? "Pack the inhaler and give the school nurse a heads-up." : "Give the school nurse a heads-up.");
    if (state.asthma || classroom) bits.push(heads);
    return bits.join(" ") || "Nothing here is over the line right now.";
  }

  function recordsLetter(s) {
    const lines = [
      "December 5, 2026",
      "",
      "Public records officer",
      s.district === "Boston" ? "Boston Public Schools" : s.district + " Public Schools",
      "",
      "Re: Records for " + s.name + (s.address ? ", " + s.address : ""),
      "",
      "I am a parent. Please send the records you already have for this school, this year and last year:",
      "1. Carbon dioxide, PM2.5, and temperature by room, and which sensors were offline.",
      "2. Lead and copper by fountain, including any fountain you could not sample.",
      "3. Work orders for heat, cooling, ventilation, and fountains.",
      "",
      "What I can already see:",
      alertCopy(s),
      "",
      "This is a draft. It is not a request until I send it.",
      "",
      "[Name]",
      "[Email or phone]"
    ];
    return lines.join("\n");
  }

  function planLetter(s) {
    return [
      "December 5, 2026",
      "",
      "Principal and school nurse",
      s.name,
      "",
      "Re: A 504 meeting",
      "",
      "My child has asthma and goes to this school. I am asking for a meeting to talk about a 504 plan.",
      "",
      alertCopy(s),
      "",
      "Please consider a room that is not running hot, a fountain that works, and a call to me when a room is stuffy or over 78°F. The 504 team decides what is right. This is a draft, not medical advice.",
      "",
      "[Name]"
    ].join("\n");
  }

  function workText(s) {
    const rooms = (s.heat && s.heat.hotRooms) || [];
    const top = rooms.find((r) => !/nurse/i.test(r[0])) || rooms[0];
    const lines = [
      "Repair request, draft",
      s.name + " · " + s.id,
      s.address || "",
      "",
      "Please look at this before another hot or stuffy day.",
      ""
    ];
    if (top) lines.push(roomLabel(top[0]) + " read " + top[1] + "°F at about 10:09 AM ET on Dec 5, 2026. Source: TerraBase (real). High starts at 78°F.");
    if (s.air && s.air.co2Over) lines.push(roomLabel(s.air.co2Room) + " read " + s.air.co2High + " ppm CO2. Source: TerraBase (real). Moderate starts at 1,000 ppm.");
    if (s.air && s.air.fault) lines.push("Sensor " + (s.air.fault.sn || "") + " in " + roomLabel(s.air.fault.room) + " read " + s.air.fault.val + " ppm. Treat that as a fault, not a room reading.");
    if (s.heat && s.heat.hvac) lines.push("HVAC field: " + s.heat.hvac + (s.heat.council ? ". On the 2025 City Council cooling list." : "."));
    if (s.water && s.water.text) lines.push("Water: " + s.water.text);
    if (!s.air && !s.heat) lines.push("Classroom sensors are not in this file. Please share the latest air, heat, and fountain readings.");
    lines.push("", "A person has to approve this before it goes to facilities.");
    return lines.filter(Boolean).join("\n");
  }

  function badge(kind, label) {
    return '<span class="badge ' + kind + '">' + esc(label) + "</span>";
  }
  function fb(key) {
    if (state.mode !== "admin") return "";
    const cur = state.feedback[key] || "";
    return '<div class="fb" role="group" aria-label="Feedback">' +
      ["Correct", "Wrong", "Needs edit", "Missing evidence"].map((label) =>
        '<button type="button" data-fb="' + esc(key) + '" data-v="' + esc(label) + '" aria-pressed="' + (cur === label) + '">' + label + "</button>"
      ).join("") + "</div>" +
      (cur ? '<p class="note">Marked ' + esc(cur) + ". Saved.</p>" : "");
  }

  function scopeIds() {
    if (state.mode === "admin") return null;
    if (state.mode === "builder") {
      const ids = builderJobs().map((job) => job.schoolId).filter(Boolean);
      return ids.length ? ids : null;
    }
    const saved = (state.scope && state.scope[state.mode]) || [];
    return saved.length ? saved : null;
  }
  function drawMarkers() {
    const list = schools().filter(visible);
    const counts = { green: 0, yellow: 0, severe: 0 };
    const scope = scopeIds();
    const hideOthers = (state.mode === "parent" || state.mode === "school") && scope && !state.showOthers;
    const placed = [];
    list.forEach((s) => {
      if (typeof s.lat !== "number") return;
      const outside = !!(scope && scope.indexOf(s.id) < 0);
      if (hideOthers && outside) return;
      const t = tierOf(s);
      counts[t.tier] += 1;
      const real = t.heatSevere || t.heatWatch || t.airSevere || t.airWatch || t.asthmaSevere || t.asthmaWatch || t.waterSevere || (s.water && s.water.state === "issue");
      const tier = !real && (!s.air && !s.heat || t.data) ? "unsure" : t.tier;
      const kinds = [];
      if (t.heatSevere || t.heatWatch) kinds.push("heat");
      if (t.airSevere || t.airWatch) kinds.push("air");
      if (t.asthmaSevere || t.asthmaWatch) kinds.push("asthma");
      if (t.waterSevere || t.waterWatch) kinds.push("water");
      if (s.buildbps) kinds.push("old-inspection");
      placed.push({ id: s.id, lat: s.lat, lon: s.lon, tier: tier, kinds: kinds, name: s.name, dim: outside && (state.mode === "builder" || !!state.showOthers), selected: s.id === state.selected });
    });
    MapStyle.setSchools(placed, state.mode, open);
    document.getElementById("count").textContent = list.length + " schools · " + counts.green + " green · " + counts.yellow + " watch · " + counts.severe + " severe";
  }

  function legend() {
    const icon = function (tier) { return window.MapStyle && MapStyle.schoolIcon ? MapStyle.schoolIcon(tier) : ""; };
    const rows = [
      ["green", "All good", "CO2 under " + T.air.co2Watch + " ppm and PM2.5 under " + T.air.pm25Watch + ". Rooms under " + T.heat.watchF + "°F. Lead under " + T.water.leadActionPpb + " µg/L. Asthma at or under the " + T.stateAsthmaAverage + "% state average."],
      ["yellow", "Keep an eye on it", "CO2 " + T.air.co2Watch + "–" + (T.air.co2Severe - 1) + " ppm, or PM2.5 " + T.air.pm25Watch + "–" + T.air.pm25Severe + ". A room at or above " + T.heat.watchF + "°F. Asthma above " + T.stateAsthmaAverage + "%. A fountain that failed, or a water test older than " + T.water.staleDays + " days."],
      ["severe", "Needs action now", T.heat.severeRoomCount + " rooms at or above " + T.heat.severeRoomF + "°F, or any room at or above " + T.heat.severeAnyF + "°F. CO2 at or above " + T.air.co2Severe + " ppm. PM2.5 at or above " + T.air.pm25Severe + ". Lead at or above " + T.water.leadActionPpb + " µg/L. Asthma at or above the " + ordinal(T.asthma.severePercentile) + " percentile with an air or heat problem."],
      ["unsure", "We're not sure. Data is missing or a sensor looks off.", "A check is not public yet, or a sensor number cannot be a real room. That is not drawn as an emergency."]
    ];
    document.getElementById("legend").innerHTML = rows.map(function (row) {
      return '<details class="key-line"><summary>' + icon(row[0]) + "<span>" + esc(row[1]) + "</span></summary><p>" + esc(row[2]) + "</p></details>";
    }).join("");
  }

  function indicatorBlocks(s) {
    const blocks = [];
    const tone = tierOf(s);
    if (s.air) {
      const bad = tone.airSevere;
      const watch = tone.airWatch;
      blocks.push('<div class="block"><h3>Air ' + (bad ? badge("warn", "Severe") : watch ? badge("watch", "Watch") : badge("", "Clear")) + " " + badge("", "Real") + "</h3>" +
        '<p class="num">' + esc(s.air.co2Med) + " ppm</p>" +
        "<p>Median carbon dioxide. Highest classroom " + esc(s.air.co2High) + " ppm in " + esc(roomLabel(s.air.co2Room)) + ". " +
        esc(s.air.co2N) + " fresh sensors, " + esc(s.air.co2Stale) + " left out as offline. PM2.5 median " + esc(s.air.pmMed) + ".</p>" +
        '<p class="note">TerraBase, Dec 5, 2026, about 10:09 AM ET. Moderate CO2 starts at 1,000 ppm.</p>' +
        (s.air.fault ? "<p>A sensor in " + esc(roomLabel(s.air.fault.room)) + " read " + esc(s.air.fault.val) + " ppm. That number is not used as the room reading.</p>" : "") +
        fb(s.id + ":air") + "</div>");
    } else if (s.region === "ma") {
      blocks.push('<div class="block"><h3>Air ' + badge("sim", "District data needed") + "</h3><p>This district has not shared classroom sensors. Boston’s public sensors do not cover it.</p></div>");
    }
    if (s.heat) {
      const bad = tone.heatSevere;
      const watch = tone.heatWatch;
      const why = (bad || watch)
        ? s.heat.hot + " rooms were at or above " + T.heat.watchF + "°F, up to " + s.heat.tempHigh + "°F in " + roomLabel(s.heat.tempRoom) + "."
        : "No room was at or above " + T.heat.watchF + "°F this morning." + (s.heat.hvac ? " HVAC: " + s.heat.hvac + "." : "");
      blocks.push('<div class="block"><h3>Heat ' + (bad ? badge("warn", "Severe") : watch ? badge("watch", "Watch") : badge("", "Clear")) + " " + badge("", "Real") + "</h3>" +
        "<p>" + esc(why) + "</p>" +
        (s.heat.hotRooms && s.heat.hotRooms.length ? "<p>" + s.heat.hotRooms.map((r) => esc(roomLabel(r[0])) + " " + esc(r[1]) + "°F").join(" · ") + "</p>" : "") +
        '<p class="note">78°F is TerraBase’s line for High. Council list: 2025 docket 0149.</p>' +
        fb(s.id + ":heat") + "</div>");
    }
    if (s.asthma) {
      blocks.push('<div class="block"><h3>Asthma ' + (tone.asthmaSevere ? badge("warn", "Severe") : tone.asthmaWatch ? badge("watch", "Watch") : badge("", "Clear")) + " " + badge("", "Real") + "</h3>" +
        '<p class="num">' + esc(s.asthma.prev) + "%</p>" +
        "<p>" + esc(ordinal(s.asthma.pctile)) + " percentile in Massachusetts. State average 10.5%. Nurse-file enrollment about " + esc(s.asthma.enr) + ".</p>" +
        '<p class="note">MA DPH school-nurse file, in the MassDEP workbook updated Dec 5, 2025.</p>' +
        fb(s.id + ":asthma") + "</div>");
    } else {
      blocks.push('<div class="block"><h3>Asthma</h3><p>No row in the K–8 nurse file for this school. No percent is invented.</p></div>');
    }
    if (s.water) {
      blocks.push('<div class="block"><h3>Water ' + (tone.waterSevere ? badge("warn", "Severe") : tone.waterWatch ? badge("watch", "Watch") : badge("", "Clear")) + " " + badge("", "Real") + "</h3>" +
        "<p>" + esc(s.water.text) + "</p>" +
        (s.water.date ? '<p class="note">Sampled ' + esc(s.water.date) + ". Action level 15 µg/L lead.</p>" : "") +
        fb(s.id + ":water") + "</div>");
    }
    if (tone.data) {
      const notes = (s.dataNotes || []).slice();
      if (tone.pmFault) notes.push("One PM2.5 reading is too high to be a real room. It is not used as an air emergency.");
      blocks.push('<div class="block"><h3>Data check <span class="badge q">?</span></h3>' +
        (notes.length ? notes.map((n) => "<p>" + esc(n) + "</p>").join("") : "<p>A sensor reading looks wrong. It is not drawn as an emergency on the map.</p>") +
        fb(s.id + ":data") + "</div>");
    }
    if (s.buildbps) {
      blocks.push('<div class="block"><h3>2015 visit ' + badge("", "Real") + "</h3><p>Ventilation " + esc(s.buildbps.vent || "not rated") + ". Air quality " + esc(s.buildbps.aq || "not rated") + ". That visit is ten years old.</p></div>");
    }
    if (state.mode === "admin" && s.building_systems && Object.keys(s.building_systems).length) {
      const bits = Object.entries(s.building_systems).map(([k, v]) => k.split(" / ")[0] + " " + v).join(". ");
      blocks.push('<div class="block"><h3>Building systems</h3><p>' + esc(bits) + ".</p></div>");
    }
    return blocks.join("");
  }

  function draftBox(draft, approveId) {
    if (!draft) return "";
    const sent = draft.status === "sent";
    return '<div class="phone" id="phone"><p class="from">Drafted by Kindred AI Bot</p><p>' + esc(draft.body) + "</p>" +
      (sent ? '<p class="note">Approved. Written to the audit log. Nothing was emailed.</p>' : '<button type="button" class="dark" id="' + approveId + '">Approve</button>') +
      fb(draft.kind + ":" + draft.id) + "</div>";
  }
  function parentActions(s) {
    const pack = state.serverDrafts[s.id] || {};
    const count = voiceCount(s.id);
    const st = listStatus(s.id);
    const countLine = count >= 5
      ? count + " families have asked the committee to look. Status: " + (st || "on committee list") + "."
      : count > 0
        ? "Under 5 families. The public list hides a count that small. Status: submitted."
        : "No family has added a voice yet.";
    return '<div class="block"><h3>What you can do</h3>' +
      '<p class="note">Kindred AI Bot drafts these from the school evidence. Nothing is marked sent until you approve.</p>' +
      '<label class="check"><input type="checkbox" id="asthma-toggle" ' + (state.asthma ? "checked" : "") + '><span>My child has asthma. Saved only on this device.</span></label>' +
      '<label class="stack">Email for the alert log<input id="alert-email" type="email" placeholder="you@school.test" value="' + esc((pack.alert && pack.alert.email) || "") + '"></label>' +
      '<div class="actions">' +
      '<button type="button" class="dark" id="act-alert">Alert me</button>' +
      '<button type="button" class="light" id="act-records">Write a records letter</button>' +
      '<button type="button" class="light" id="act-504">Write a 504 letter</button>' +
      '<button type="button" class="light" id="act-voice">Escalate to School Committee</button>' +
      "</div>" +
      draftBox(pack.alert, "act-alert-approve") +
      draftBox(pack.escalate, "act-voice-approve") +
      '<p class="status">' + esc(countLine) + "</p>" +
      "</div>";
  }

  function schoolActions(s) {
    const w = state.work[s.id] || {};
    const step = w.step || "";
    return '<div class="block"><h3>For the school</h3>' +
      '<p class="note">Kindred AI Bot writes the request. A person approves it before it goes to facilities.</p>' +
      '<div class="actions">' +
      (step ? "" : '<button type="button" class="dark" id="act-draft">Send repair request to facilities</button>') +
      (step === "drafted" ? '<button type="button" class="dark" id="act-approve">Approve draft</button>' : "") +
      (step === "approved" ? '<button type="button" class="light" id="act-submit">Submit to facilities</button>' : "") +
      (step === "submitted" ? '<button type="button" class="light" id="act-close">Mark closed</button>' : "") +
      '<button type="button" class="light" id="act-fixed">Mark fixed</button>' +
      "</div>" +
      (step ? '<p class="status">Repair request: ' + esc(statusLabel(step)) + ".</p>" : '<p class="status">No repair request yet.</p>') +
      (w.text ? '<pre class="where" style="white-space:pre-wrap">' + esc(w.text) + "</pre>" + fb(s.id + ":work") : "") +
      '<p class="status">Family voices: ' + (voiceCount(s.id) >= 5 ? voiceCount(s.id) + " · " + esc(listStatus(s.id) || "on committee list") : "under 5, hidden") + ".</p>" +
      "</div>";
  }

  function auditBlock() {
    if (!state.audit.length) return "";
    return '<div class="block"><h3>Audit</h3>' + state.audit.slice(0, 6).map((line) => "<p>" + esc(line) + "</p>").join("") + "</div>";
  }

  function plainWhy(tone) {
    if (tone.heatSevere || tone.heatWatch) return "A room was hot this morning.";
    if (tone.airSevere || tone.airWatch) return "A classroom was stuffy.";
    if (tone.waterSevere || tone.waterWatch) return "A fountain needs a look.";
    if (tone.asthmaSevere || tone.asthmaWatch) return "More students than usual have asthma.";
    if (tone.data) return "A sensor reading looks off.";
    return "The lines we can see are clear.";
  }
  function plainStatus(s) {
    const tone = tierOf(s);
    if (tone.tier === "severe") return { label: "Needs action", why: plainWhy(tone) };
    if (tone.tier === "yellow") return { label: "Keep an eye on it", why: plainWhy(tone) };
    return { label: "Looks good today", why: "Nothing we can see is over the line." };
  }
  function issuesFor(id) {
    return (LIFE.issues || []).filter((item) => item.schoolId === id).sort((a, b) => (b.urgency || 0) - (a.urgency || 0) || a.id - b.id);
  }
  function openRequests() {
    return (LIFE.issues || []).filter((item) => item.status !== "notified").slice().sort((a, b) => a.id - b.id);
  }
  function builderJobs() {
    const live = ["assigned", "in_progress", "scheduled", "quote_draft", "quote_ok", "done_draft", "done", "recheck_draft", "recheck", "resolve_draft", "resolved", "notice_draft", "open"];
    return (LIFE.issues || []).filter((item) => live.indexOf(item.status) >= 0 || item.builder);
  }
  const ICON_BY_LABEL = {
    "Alert me": "alert-me",
    "Alert me if it gets worse": "alert-me",
    "Alert me if this changes": "alert-me",
    "Ask the school to fix it": "ask-school-fix",
    "Ask the school about it": "ask-school-fix",
    "Take it to the School Committee": "school-committee",
    "Escalate to School Committee": "school-committee",
    "Ask for this data": "ask-for-data",
    "Request the records": "request-records",
    "Ask for a new air check": "new-air-check",
    "Send repair request to facilities": "repair-request",
    "Request cooling repair quote": "repair-request",
    "Request heating repair": "repair-request",
    "Request ventilation fix": "repair-request",
    "Request water testing & fixture fix": "repair-request",
    "Request asthma-trigger cleanup": "repair-request",
    "Request inspection from facilities": "repair-request",
    "Request a new inspection": "schedule-reinspection",
    "Tell parents": "tell-parents",
    "Tell parents what's happening": "tell-parents",
    "Mark fixed": "mark-fixed",
    "Add a CO2 sensor to those rooms": "add-sensor",
    "Approve priority and budget": "approve-priority",
    "Assign a builder": "assign-builder",
    "Approve what the bots learned": "approve-learning",
    "Approve what Kindred AI Bots learned": "approve-learning",
    "Schedule re-inspection": "schedule-reinspection",
    "Draft quote": "draft-quote",
    "Inspect and draft a quote": "draft-quote",
    "Mark done and add a photo": "done-with-photo",
    "Mark done with a photo and a new reading": "done-with-photo",
    "Request a re-check": "request-recheck",
    "Respond to parent": "tell-parents",
    "Request repair/quote": "repair-request",
    "Update status": "mark-fixed"
  };
  const ICON_BY_ACT = {
    alert: "alert-me", ask: "ask-school-fix", write: "ask-school-fix", fix: "ask-school-fix",
    records: "request-records", committee: "school-committee", router: "repair-request",
    tell: "tell-parents", budget: "approve-priority", assign: "assign-builder",
    learn: "approve-learning", quote: "draft-quote", done: "done-with-photo", recheck: "request-recheck"
  };
  const TEXT_ONLY_ACT = { approve: 1, "approve-draft": 1, "router-send": 1, "router-edit": 1, "router-skip": 1 };
  function actionIcon(id, label) {
    if (TEXT_ONLY_ACT[id] || label === "Approve" || label === "Approve draft" || label === "Approve & send" || label === "Edit" || label === "Skip" || label === "Refresh air") return "";
    const iconId = ICON_BY_LABEL[label] || ICON_BY_ACT[id] || "";
    if (!iconId) return "";
    const base = "icons/96/" + iconId;
    return '<img class="act-ico" data-icon="' + esc(iconId) + '" src="' + base + '.webp" width="28" height="28" alt="" onerror="this.onerror=null;this.src=\'' + base + '.png\'">';
  }
  function pilotButtons(buttons) {
    return '<div class="pilot-actions">' + buttons.map((b) =>
      '<button type="button" class="' + (b.suggest ? "dark" : "light") + '" data-act="' + esc(b.act) + '"' +
      (b.issue ? ' data-issue="' + esc(b.issue) + '"' : "") +
      (b.learn ? ' data-learn="' + esc(b.learn) + '"' : "") +
      (b.topic ? ' data-topic="' + esc(b.topic) + '"' : "") +
      (b.school ? ' data-school="' + esc(b.school) + '"' : "") +
      (b.request ? ' data-request="' + esc(b.request) + '"' : "") +
      (b.index != null ? ' data-index="' + esc(b.index) + '"' : "") +
      (b.type ? ' data-type="' + esc(b.type) + '"' : "") +
      (b.trade ? ' data-trade="' + esc(b.trade) + '"' : "") +
      (b.kind ? ' data-kind="' + esc(b.kind) + '"' : "") +
      (b.card ? ' data-card="' + esc(b.card) + '"' : "") +
      ">" + actionIcon(b.act, b.label) + "<span>" + esc(b.label) + "</span></button>"
    ).join("") + "</div>";
  }
  function evidenceBlock(s) {
    if (!s) return "";
    const buildings = s.buildings || [];
    const buildingNote = buildings.length > 1
      ? "<p>This school has " + buildings.length + " buildings.</p><p>" + buildings.map((b) => esc(b.label) + (b.address ? " · " + esc(b.address) : "")).join("<br>") + "</p>"
      : "";
    return '<details class="evidence"><summary>See the evidence</summary>' + buildingNote + indicatorBlocks(s) + "</details>";
  }
  function photoHtml(issue) {
    if (!issue || !issue.photo || String(issue.photo).indexOf("data:image/") !== 0) return "";
    return '<img class="job-photo" alt="Photo of the finished work" src="' + esc(issue.photo) + '">';
  }
  function panelShell(micro, title, status, why, body) {
    return '<button type="button" class="close" id="panel-close">Close</button>' +
      '<p class="micro">' + esc(micro) + "</p><h2>" + esc(title) + "</h2>" +
      (status ? '<p class="status-line">' + esc(status) + "</p>" : "") +
      (why ? "<p>" + esc(why) + "</p>" : "") +
      (state.banner ? '<p class="note">' + esc(state.banner) + "</p>" : "") +
      ((body || "").indexOf("issue-carousel") >= 0 ? (body || "") : '<div class="panel-scroll">' + (body || "") + "</div>");
  }
  function approveCard(issue) {
    return '<p class="draft">' + esc(issue.draft) + "</p>" + photoHtml(issue) +
      pilotButtons([{ act: "approve", issue: issue.id, label: "Approve", suggest: true }]);
  }
  function parentDraft(id) {
    const pack = state.serverDrafts[id] || {};
    const slots = ["alert", "ask", "fix", "committee", "records", "escalate"];
    for (let i = 0; i < slots.length; i += 1) {
      const slot = slots[i];
      const draft = pack[slot];
      if (draft && draft.status !== "sent") return Object.assign({ slot: slot }, draft);
    }
    return null;
  }
  function rnd(n) {
    const x = Number(n);
    return Number.isFinite(x) ? String(Math.round(x)) : "";
  }
  function classTemp(s) {
    const rooms = (s.heat && s.heat.hotRooms) || [];
    const indoor = rooms.filter((r) => r && r[0] && !/nurse|bus|outdoor|roof|outside/i.test(String(r[0])));
    if (indoor.length) return indoor[0][1];
    if (s.heat && s.heat.tempRoom && !/nurse|bus|outdoor|roof|outside/i.test(s.heat.tempRoom)) return s.heat.tempHigh;
    return s.heat ? s.heat.tempMed || s.heat.tempHigh : null;
  }
  function meter(pct) {
    const left = Math.max(2, Math.min(98, pct));
    return '<div class="meter" aria-hidden="true"><i style="left:' + left + '%"></i></div>';
  }
  function place(value, greenMax, amberMax) {
    const v = Number(value) || 0;
    if (v <= greenMax) return (v / Math.max(greenMax, 1)) * 33;
    if (v <= amberMax) return 33 + ((v - greenMax) / Math.max(amberMax - greenMax, 1)) * 33;
    return Math.min(97, 66 + ((v - amberMax) / Math.max(amberMax, 1)) * 33);
  }
  function verdictButtons(level, topic) {
    if (level === "good") {
      return pilotButtons([{ act: "alert", topic: topic, label: "Alert me if this changes" }]);
    }
    if (level === "watch") {
      return pilotButtons([
        { act: "alert", topic: topic, label: "Alert me", suggest: true },
        { act: "ask", topic: topic, label: "Ask the school about it" }
      ]);
    }
    return pilotButtons([
      { act: "alert", topic: topic, label: "Alert me if it gets worse", suggest: true },
      { act: "fix", topic: topic, label: "Ask the school to fix it" },
      { act: "committee", topic: topic, label: "Take it to the School Committee" }
    ]);
  }
  function cardShell(level, icon, title, line, bar, buttons, evidence) {
    return '<article class="verdict ' + level + '" tabindex="0" role="region" aria-label="' + esc(title || "School details") + '"><p class="verdict-line"><span class="vic" aria-hidden="true">' + icon + '</span>' + esc(title) + "</p>" +
      "<p>" + esc(line) + "</p>" + bar + buttons +
      '<details class="evidence"><summary>See the evidence</summary>' + evidence + "</details></article>";
  }
  function waterHidden(s) {
    const w = s.water;
    if (!w) return "missing";
    const text = w.text || "";
    if (/not transcribed/i.test(text) || w.state === "unopened") return "untranscribed";
    if ((/no table|not in the public folder|no SY20/i.test(text)) && w.leadPpb == null) return "missing";
    return "";
  }
  function parentCards(s) {
    const tone = tierOf(s);
    const cards = [];
    const missing = [];
    if (s.air && (s.air.co2Med != null || s.air.co2High != null)) {
      const level = tone.airSevere ? "bad" : tone.airWatch ? "watch" : "good";
      const med = rnd(s.air.co2Med);
      const high = rnd(s.air.co2High);
      const title = level === "good" ? "Air is good today" : level === "watch" ? "Keep an eye on it" : "Needs action";
      const line = level === "good"
        ? "Classroom air is " + med + " ppm, well under " + T.air.co2Watch + ", where rooms start to feel stuffy."
        : "One classroom reached " + high + " ppm. Rooms start to feel stuffy at " + T.air.co2Watch + ".";
      const ev = "<p>Median " + esc(s.air.co2Med) + " ppm. Highest " + esc(s.air.co2High) + " ppm in " + esc(roomLabel(s.air.co2Room)) + ".</p>" +
        "<p>" + esc(s.air.co2N) + " fresh sensors. PM2.5 median " + esc(s.air.pmMed) + ".</p>" +
        (s.air.fault ? "<p>A sensor in " + esc(roomLabel(s.air.fault.room)) + " read " + esc(s.air.fault.val) + " ppm. That number is not the room reading.</p>" : "") +
        "<p class=\"note\">TerraBase, about 10:09 AM ET on Dec 5, 2026. Moderate starts at " + T.air.co2Watch + " ppm.</p>";
      cards.push({ level: level, html: cardShell(level, "Air", title, line, meter(place(s.air.co2High || s.air.co2Med, T.air.co2Watch, T.air.co2Severe)), flowSlot(s, "air"), ev) });
    } else if (s.region !== "ma") missing.push("classroom air");
    if (s.heat && (s.heat.tempHigh != null || s.heat.tempMed != null)) {
      const level = tone.heatSevere ? "bad" : tone.heatWatch ? "watch" : "good";
      const high = rnd(classTemp(s));
      const title = level === "bad" ? "Too hot in class today: needs action" : level === "watch" ? "Keep an eye on it" : "Temperature is good today";
      const line = level === "good"
        ? "Classrooms stayed around " + rnd(s.heat.tempMed) + "°F, under " + T.heat.watchF + "°F."
        : "Some classrooms hit " + high + "°F. Above " + T.heat.watchF + "°F is too hot to learn well.";
      const rooms = (s.heat.hotRooms || []).map((r) => esc(roomLabel(r[0])) + " " + esc(r[1]) + "°F").join(" · ");
      const ev = "<p>" + (rooms || "No room was over the line.") + "</p><p class=\"note\">78°F is the line for High. Council list: 2025 docket 0149.</p>";
      cards.push({ level: level, html: cardShell(level, "Heat", title, line, meter(place(classTemp(s), T.heat.watchF, T.heat.severeRoomF)), flowSlot(s, "heat"), ev) });
    } else missing.push("temperature");
    if (s.asthma && s.asthma.prev != null) {
      const level = tone.asthmaSevere ? "bad" : tone.asthmaWatch ? "watch" : "good";
      const prev = rnd(s.asthma.prev);
      const title = level === "good" ? "Asthma looks usual today" : level === "watch" ? "Keep an eye on it" : "Needs action";
      const line = level === "bad"
        ? prev + "% of students in the nurse file have asthma, and the building also has a heat or air problem."
        : prev + "% of students in the nurse file have asthma. The state average is " + T.stateAsthmaAverage + "%.";
      const ev = "<p>" + esc(ordinal(s.asthma.pctile)) + " percentile. Nurse-file enrollment about " + esc(s.asthma.enr) + ".</p><p class=\"note\">MA DPH school-nurse file, MassDEP workbook updated Dec 5, 2025.</p>";
      cards.push({ level: level, html: cardShell(level, "Asthma", title, line, meter(place(s.asthma.prev, T.stateAsthmaAverage, 20)), flowSlot(s, "asthma"), ev) });
    } else missing.push("asthma");
    const waterGap = waterHidden(s);
    if (!waterGap && s.water) {
      const level = tone.waterSevere ? "bad" : tone.waterWatch ? "watch" : "good";
      const lead = s.water.leadPpb;
      const title = level === "good" ? "Water is good today" : level === "watch" ? "Keep an eye on it" : "Needs action";
      const line = lead == null
        ? "A fountain at this school needs a look."
        : level === "bad"
          ? "Lead is " + rnd(lead) + " µg/L. The action level is " + T.water.leadActionPpb + "."
          : "The highest lead we have is " + lead + " µg/L, under the " + T.water.leadActionPpb + " µg/L action level.";
      const ev = "<p>" + esc(s.water.text || "") + "</p>" + (s.water.date ? "<p class=\"note\">Sampled " + esc(s.water.date) + ".</p>" : "");
      cards.push({ level: level, html: cardShell(level, "Water", title, line, meter(place(lead || 0, T.water.leadActionPpb, T.water.leadActionPpb)), flowSlot(s, "water"), ev) });
    } else if (s.water || s.region === "boston") missing.push("water");
    if (s.buildbps) {
      const title = "Keep an eye on it: this hasn't been checked since 2015.";
      const line = "Ventilation was " + (s.buildbps.vent || "not rated") + ". Air quality was " + (s.buildbps.aq || "not rated") + ".";
      cards.push({ level: "watch", html: cardShell("watch", "Check", title, line, meter(70), flowSlot(s, "check"), "<p>BuildBPS visit, 2015. Ventilation " + esc(s.buildbps.vent || "not rated") + ". Air quality " + esc(s.buildbps.aq || "not rated") + ".</p>") });
    }
    const rank = { bad: 0, watch: 1, good: 2 };
    cards.sort((a, b) => rank[a.level] - rank[b.level]);
    return { cards: issueCarousel(cards), missing: missing };
  }
  function issueCarousel(cards, head) {
    if (!cards.length) return "";
    const need = cards.filter((c) => c.level === "bad").length;
    const count = need === 1 ? "1 issue needs action" : need + " issues need action";
    const dots = cards.map((_, i) => '<button type="button" class="dot" role="tab" data-dot="' + i + '" aria-selected="false" aria-label="Card ' + (i + 1) + '"></button>').join("");
    const label = head
      ? '<span class="car-name">' + esc(head.name) + "</span>" + head.pill
      : "<p>" + count + "</p>";
    return '<div class="carousel-head"><button type="button" data-car="prev" aria-label="Previous card">‹</button><div class="car-title">' + label + '</div><button type="button" data-car="next" aria-label="Next card">›</button></div>' +
      '<div class="carousel" id="issue-carousel" tabindex="0">' + cards.map((c) => c.html).join("") + "</div>" +
      '<div class="dots" role="tablist" aria-label="Issue cards">' + dots + "</div>";
  }
  function parentSuggestion(s) {
    const tone = tierOf(s);
    if (tone.tier !== "severe" && (tone.asthmaWatch || tone.asthmaSevere)) return "write";
    if (tone.tier === "yellow" && tone.waterWatch) return "write";
    return "alert";
  }
  const PARENT_FLOWS = [
    { kind: "air_check", label: "Ask for a new air check" },
    { kind: "records", label: "Request the records" },
    { kind: "committee", label: "Take it to the School Committee" }
  ];
  const SCHOOL_FLOWS = [
    { kind: "inspection", label: "Request inspection from facilities" },
    { kind: "sensor", label: "Add a CO2 sensor to those rooms" },
    { kind: "tell", label: "Tell parents what's happening" }
  ];
  function roleActions(school, card) {
    const rows = state.mode === "school" ? SCHOOL_FLOWS : PARENT_FLOWS;
    return pilotButtons(rows.map((row, i) => ({
      act: "flow-start", kind: row.kind, card: card, school: school.id, label: row.label, suggest: i === 0
    })));
  }
  function statusPill(status) {
    const key = status === "drafting" ? "in_progress" : status;
    const known = { in_progress: 1, sent: 1, responded: 1, done: 1, assigned: 1 };
    const cls = known[key] ? key : "sent";
    return '<span class="pill pill-' + esc(cls) + '">' + esc(statusLabel(status)) + "</span>";
  }
  function progressHtml(item) {
    const steps = [["drafting", "In progress"], ["sent", "Sent"], ["responded", "Responded"], ["done", "Done"]];
    const status = item.status === "in_progress" ? "drafting" : item.status;
    const at = steps.findIndex((step) => step[0] === status);
    const times = item.step_times || {};
    return '<div class="steps">' + steps.map((step, i) => {
      const stamp = shortTime(times[step[0]] || (step[0] === "drafting" ? times.in_progress : "") || "");
      return '<div class="step' + (i <= at ? " on" : "") + (i === at ? " cur " + (step[0] === "drafting" ? "in_progress" : step[0]) : "") + '"><i></i><span>' + step[1] + "</span><small>" + esc(stamp) + "</small></div>";
    }).join("") + "</div>";
  }
  function threadHtml(item) {
    const rows = item.thread || [];
    if (!rows.length) return "";
    return '<div class="thread">' + rows.map((msg) =>
      '<p><strong>' + esc(msg.from || "") + '</strong> <small>' + esc(shortTime(msg.at || "")) + "</small><br>" + shown(msg.text || "") + "</p>"
    ).join("") + "</div>";
  }
  function mailNote() {
    return "";
  }
  function myRequests() {
    const rows = (CARE || []).filter((item) => item.role === state.mode);
    if (!rows.length) return "";
    return '<div class="block"><h3>My requests</h3>' + rows.slice(0, 4).map((item) =>
      "<p><strong>" + esc(item.title) + "</strong> " + statusPill(item.status) + "</p>"
    ).join("") + "</div>";
  }
  function flowSlot(school, card) {
    const flow = state.flow;
    if (!flow || flow.school !== school.id) return roleActions(school, card);
    if (flow.card && flow.card !== card) return roleActions(school, card);
    if (!flow.card) flow.card = card;
    if (flow.phase === "writing") return '<p class="shimmer">Kindred AI Bot is writing your letter…</p>';
    if (flow.phase === "sent") {
      return '<p class="sent-row"><span>Sent · we\'ll notify you when they reply</span><button type="button" class="textish" data-act="flow-view">View</button></p>';
    }
    const sendLabel = "Approve & send";
    return '<p class="note">Drafted by Kindred AI Bot</p>' +
      '<label class="note">Subject<input id="flow-subject" value="' + esc(flow.subject || "") + '"></label>' +
      '<label class="note">Letter<textarea id="flow-draft">' + esc(flow.draft || "") + "</textarea></label>" +
      pilotButtons([
        { act: "flow-save", label: "Save" },
        { act: "flow-send", label: sendLabel, suggest: true }
      ]);
  }
  function schoolWorkCard(s) {
    return '<article class="verdict watch"><p class="verdict-line">What you can do</p><p>Kindred AI Bot drafts the note. You approve it.</p>' + flowSlot(s, "school") + "</article>";
  }
  function inboxUrl() {
    const ids = scopeIds() || [];
    return "/api/inbox?role=" + encodeURIComponent(state.mode) + "&schools=" + encodeURIComponent(ids.join(","));
  }
  function paintBell() {
    const count = NOTICES.filter((item) => !item.read).length;
    const badge = document.getElementById("bell-count");
    const bell = document.getElementById("bell");
    if (!badge || !bell) return;
    badge.hidden = count === 0;
    badge.textContent = String(count);
    bell.setAttribute("aria-label", count ? count + " notifications" : "Notifications");
  }
  function renderBellMenu() {
    const menu = document.getElementById("bell-menu");
    if (!menu || menu.hidden) return;
    menu.innerHTML = NOTICES.length
      ? NOTICES.slice(0, 8).map((item) => '<button type="button" class="bell-row" data-note="' + esc(item.id) + '" data-message="' + esc(item.message_id) + '"><strong>' + esc(item.title) + "</strong><small>" + esc(shortTime(item.created_at || "")) + "</small><span>" + esc(item.preview || "") + "</span></button>").join("")
      : "<p>No updates yet.</p>";
  }
  function refreshCare() {
    const before = {};
    (CARE || []).forEach((item) => { before[item.id] = item.status; });
    return Promise.all([
      fetch("/api/care").then((r) => r.ok ? r.json() : { requests: [] }).catch(() => ({ requests: [] })),
      fetch(inboxUrl()).then((r) => r.ok ? r.json() : { notifications: [] }).catch(() => ({ notifications: [] }))
    ]).then((pair) => {
      CARE = pair[0].requests || [];
      NOTICES = pair[1].notifications || [];
      paintBell();
      renderBellMenu();
      const changed = CARE.some((item) => before[item.id] && before[item.id] !== item.status);
      if (changed) renderPanel();
      if (state.mode === "admin") loadAdminInbox();
      if (state.mode === "builder") loadBuilderCare();
    }).catch(() => {});
  }
  const CARE_ACTION_LABELS = {
    approve: "Approve priority",
    assign: "Assign builder",
    reply: "Reply",
    close: "Close",
    accept: "Accept quote",
    reject: "Reject quote"
  };
  function adminCareActions(item) {
    const names = item.actions || [];
    return names.filter((name) => CARE_ACTION_LABELS[name]).map((name) => ({
      act: name === "accept" ? "care-accept" : name === "reject" ? "care-reject" : "care-" + name,
      request: item.id,
      label: CARE_ACTION_LABELS[name]
    }));
  }
  function loadAdminInbox() {
    const el = document.getElementById("admin-inbox");
    if (!el) return;
    fetch("/api/admin/inbox").then((r) => r.ok ? r.json() : { schools: [] }).then((data) => {
      const schools = data.schools || [];
      el.innerHTML = "<h3>Inbox</h3>" + (schools.length ? schools.slice(0, 4).map((group) =>
        "<p><strong>" + esc(group.school_name || group.school_code) + "</strong></p>" +
        (group.requests || []).slice(0, 3).map((item) =>
          "<p>" + esc(item.title) + " " + statusPill(item.status) + "</p>" +
          (item.quote_status === "pending" ? "<p class=\"note\">Quote submitted" + (item.quote_amount ? " · " + esc(item.quote_amount) : "") + "</p>" : "") +
          pilotButtons(adminCareActions(item))
        ).join("")
      ).join("") : "<p class=\"note\">No requests yet.</p>");
    }).catch(() => {});
  }
  function savedQuote(id) {
    try { return JSON.parse(sessionStorage.getItem("hs-quote-" + id) || "{}"); } catch (e) { return {}; }
  }
  function builderQuoteBlock(job) {
    const head = "<p><strong>" + esc(job.title) + "</strong> <span class=\"note\">" + esc(job.school_name || "") + "</span> " + statusPill(job.status) + "</p>";
    if (!job.builder) {
      return head + "<p class=\"note\">Waiting for the district to assign a builder.</p>";
    }
    if (job.quote_status === "pending") {
      return head + "<p class=\"note\">Quote submitted</p><p>" +
        esc(job.quote_amount || "Amount not listed") +
        (job.quote_date ? " · " + esc(job.quote_date) : "") + "</p>" +
        (job.quote_note ? "<p>" + esc(job.quote_note) + "</p>" : "") +
        "<p class=\"note\">Waiting for the district to accept it.</p>";
    }
    if (job.status === "in_progress") {
      return head + "<p class=\"note\">Quote accepted. The work is in progress.</p>" +
        (job.quote_amount ? "<p>" + esc(job.quote_amount) + (job.quote_date ? " · " + esc(job.quote_date) : "") + "</p>" : "") +
        "<label class=\"note\">Note<textarea id=\"quote-note-" + esc(job.id) + "\">" + esc(job.note || "") + "</textarea></label>" +
        pilotButtons([{ act: "care-done", request: job.id, label: "Mark done", suggest: true }]);
    }
    if (job.quote_status === "accepted") {
      return head + "<p class=\"note\">Quote accepted</p>" +
        pilotButtons([{ act: "care-progress", request: job.id, label: "Mark in progress", suggest: true }]);
    }
    if (job.status === "assigned" || job.quote_status === "rejected") {
      return head +
        (job.quote_status === "rejected" ? "<p class=\"note\">The last quote was not accepted. Send another.</p>" : "") +
        "<label class=\"note\">Amount<input id=\"quote-amount-" + esc(job.id) + "\" value=\"" + esc(job.quote_amount || savedQuote(job.id).amount || "") + "\"></label>" +
        "<label class=\"note\">Date<input id=\"quote-date-" + esc(job.id) + "\" value=\"" + esc(job.quote_date || savedQuote(job.id).date || "") + "\"></label>" +
        "<label class=\"note\">Note<textarea id=\"quote-note-" + esc(job.id) + "\">" + esc(job.quote_note || savedQuote(job.id).note || "") + "</textarea></label>" +
        pilotButtons([{ act: "care-quote", request: job.id, label: "Submit quote", suggest: true }]);
    }
    return head + "<p class=\"note\">Waiting for the district to assign a builder.</p>";
  }
  function loadBuilderCare() {
    fetch("/api/builder/jobs").then((r) => r.ok ? r.json() : { open: [], assigned: [] }).then((data) => {
      state.careJobs = data;
      const el = document.getElementById("builder-care");
      if (!el) return;
      const jobs = (data.assigned || []).concat(data.open || []).filter((job) => job.status !== "done");
      el.innerHTML = "<h3>Quotes</h3>" + (jobs.length ? jobs.slice(0, 4).map(builderQuoteBlock).join("") : "<p class=\"note\">Assigned and open quotes show up here.</p>");
    }).catch(() => {});
  }
  function parseStamp(value) {
    if (!value) return null;
    let text = String(value).trim();
    const clock = text.match(/^(\d{1,2}):(\d{2})\s*([AP]M)$/i);
    if (clock) {
      let hour = parseInt(clock[1], 10) % 12;
      if (clock[3].toUpperCase() === "PM") hour += 12;
      text = new Date().toISOString().slice(0, 10) + "T" + String(hour).padStart(2, "0") + ":" + clock[2] + ":00Z";
    } else if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(text) && !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)) {
      text = text.replace(" ", "T");
      if (/T\d{2}:\d{2}$/.test(text)) text += ":00";
      text += "Z";
    }
    const date = new Date(text);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  function shortTime(value) {
    const date = parseStamp(value);
    if (!date) return "";
    const diff = Date.now() - date.getTime();
    if (diff >= 0 && diff < 60000) return "Just now";
    if (diff >= 0 && diff < 3600000) return Math.max(1, Math.round(diff / 60000)) + " min ago";
    const sameDay = date.toDateString() === new Date().toDateString();
    if (sameDay) return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    return date.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  }
  function ordinal(value) {
    const n = Math.round(Number(value));
    if (!Number.isFinite(n)) return "";
    const mod100 = n % 100;
    const mod10 = n % 10;
    const suffix = mod100 >= 11 && mod100 <= 13 ? "th" : mod10 === 1 ? "st" : mod10 === 2 ? "nd" : mod10 === 3 ? "rd" : "th";
    return n + suffix;
  }
  function gradeLabel(grades) {
    const raw = String(grades || "").trim();
    if (!raw) return "";
    const names = { PK: "Pre-K", KG: "K", KF: "K", K0: "K", K1: "K", K2: "K" };
    for (let i = 1; i <= 12; i += 1) names[String(i).padStart(2, "0")] = String(i);
    if (/^[A-Z0-9]{1,2}([,\-][A-Z0-9]{1,2})+$/i.test(raw)) {
      const parts = raw.split(/[,\-]/).map((part) => names[part.toUpperCase()] || part);
      if (parts.length === 1) return parts[0];
      return parts[0] + " to " + parts[parts.length - 1];
    }
    return raw;
  }
  function messageSteps(status) {
    const order = ["draft", "sent", "replied"];
    const labels = ["Drafting", "Sent", "Replied"];
    const at = Math.max(0, order.indexOf(status));
    return '<div class="steps">' + labels.map((label, i) =>
      '<div class="step' + (i <= at ? " on" : "") + (i === at ? " cur" : "") + '"><i></i><span>' + label + "</span></div>"
    ).join("") + "</div>";
  }
  function renderDrawer() {
    const drawer = document.getElementById("drawer");
    if (!drawer) return;
    const message = state.drawer && state.drawer.message;
    if (!message) { drawer.hidden = true; return; }
    drawer.hidden = false;
    const reply = state.drawer.reply;
    const replyBox = reply
      ? '<p class="note">Drafted by Kindred AI Bot</p><label class="note">Subject<input id="reply-subject" value="' + esc(reply.subject || "") + '"></label><label class="note">Letter<textarea id="reply-body">' + esc(reply.body || "") + "</textarea></label>" +
        pilotButtons([{ act: "reply-save", label: "Save" }, { act: "reply-send", label: "Approve & send", suggest: true }])
      : pilotButtons([{ act: "reply-start", label: "Reply" }]);
    drawer.innerHTML = '<button type="button" class="close" id="drawer-close">Close</button>' +
      "<p class=\"micro\">" + esc(message.from_role) + " to " + esc(message.to_role) + "</p>" +
      "<h2>" + esc(message.subject || "Message") + "</h2>" +
      messageSteps(message.status) +
      "<p class=\"note\">" + esc(shortTime(message.updated_at || message.created_at || "")) + "</p>" +
      '<p class="draft">' + shown(message.body || "") + "</p>" +
      '<p><button type="button" class="textish" data-open="' + esc(message.to_school_id || "") + '">View request</button></p>' +
      replyBox;
  }
  function openNotice(noteId, messageId) {
    const note = NOTICES.find((item) => String(item.id) === String(noteId));
    if (note) note.read = true;
    paintBell();
    api("/api/notifications/" + noteId + "/read", {}).catch(() => {});
    fetch("/api/messages/" + messageId).then((r) => r.json()).then((message) => {
      state.drawer = { message: message, reply: null };
      renderDrawer();
      const menu = document.getElementById("bell-menu");
      if (menu) menu.hidden = true;
    }).catch(() => {});
  }
  function upsertCare(row) {
    const next = (CARE || []).filter((item) => item.id !== row.id);
    next.unshift(row);
    CARE = next;
  }
  function startFlow(button) {
    const school = byId(button.dataset.school || state.selected);
    if (!school || !button.dataset.kind) return;
    state.flow = { card: button.dataset.card || "school", school: school.id, kind: button.dataset.kind, phase: "writing", draft: "", recipient: "" };
    renderPanel();
    const started = Date.now();
    api("/api/care", { school_code: school.id, action: button.dataset.kind, role: state.mode }).then((row) => {
      setTimeout(() => {
        if (!state.flow || state.flow.kind !== row.action || state.flow.school !== school.id) return;
        state.flow.phase = "draft";
        state.flow.draft = (row.message && row.message.body) || row.draft;
        state.flow.subject = (row.message && row.message.subject) || row.title;
        state.flow.message = row.message || null;
        state.flow.recipient = row.recipient;
        state.flow.request = row;
        upsertCare(row);
        renderPanel();
        rememberPlace(true);
      }, Math.max(0, 700 - (Date.now() - started)));
    }).catch((err) => {
      state.flow = null;
      state.banner = err.message;
      renderPanel();
    });
  }
  function sendFlow() {
    const flow = state.flow;
    if (!flow || !flow.request) return;
    const box = document.getElementById("flow-draft");
    const subjectBox = document.getElementById("flow-subject");
    const draft = box ? box.value : flow.draft;
    const subject = subjectBox ? subjectBox.value : flow.subject;
    api("/api/care/" + flow.request.id + "/send", { draft: draft, subject: subject }).then((row) => {
      flow.phase = "sent";
      flow.draft = draft;
      flow.subject = subject;
      flow.message = row.message || flow.message;
      if (flow.message) { flow.message.body = draft; flow.message.subject = subject; flow.message.status = "sent"; }
      flow.recipient = row.recipient;
      flow.request = row;
      upsertCare(row);
      renderPanel();
      rememberPlace(true);
    }).catch((err) => { state.banner = err.message; renderPanel(); });
  }
  function schoolFacts(s) {
    if (!s) return "";
    const grades = String(s.grades || "").trim();
    const year = s.yearBuilt ? String(s.yearBuilt) : "";
    const count = Number(s.enrollment);
    const closed = String(s.name || "").indexOf("*") >= 0;
    let enrollment = "Enrollment isn't in the SY2026 file.";
    if (Number.isFinite(count) && count > 0) {
      enrollment = Math.round(count) + " students" + (s.enrollmentSource === "nurse-file" ? " in the nurse file" : "");
    } else if (closed) {
      enrollment = "No current enrollment. This program is closed.";
    }
    const bits = [
      s.address ? s.address : "Street address isn't in this directory" + (s.district ? ". " + s.district : "") + ".",
      grades ? "Grades " + gradeLabel(grades) : "Grades aren't in the 2015 building file.",
      enrollment,
      year ? "Built " + year : "Year built isn't in the 2015 building file."
    ];
    if (s.lowIncome == null || s.lowIncome === "") bits.push("The low-income share isn't in the SY2026 file.");
    return '<p class="where">' + bits.map(esc).join(" · ") + "</p>";
  }
  function parentPanel() {
    const s = byId(state.selected || state.childSchool || LIFE.demoSchoolId);
    if (!s) return "";
    const pack = parentCards(s);
    const draft = parentDraft(s.id);
    const saved = state.childSchool === s.id
      ? '<p class="note">This is your child\'s school.</p>'
      : '<p><button type="button" class="textish" data-act="save-child">Save as my child\'s school</button></p>';
    const draftHtml = draft
      ? '<p class="draft">' + esc(draft.body) + "</p>" + pilotButtons([{ act: "approve-draft", label: "Approve", suggest: true }])
      : "";
    const quiet = pack.missing.length
      ? '<p class="quiet">Some checks aren\'t public yet for this school (' + esc(pack.missing.join(", ")) + ").</p>" +
        pilotButtons([{ act: "records", topic: "Public records for what is not public yet at " + s.name + ": " + pack.missing.join(", ") + ".", label: "Ask for this data", suggest: true }])
      : "";
    return panelShell("Parent", s.name, "", "", schoolFacts(s) + saved + draftHtml + pack.cards + quiet + myRequests());
  }
  function repairsFor(schoolId) {
    return (REPAIRS || []).filter((item) => item.school_code === schoolId);
  }
  function requestTitle(type) {
    return {
      cooling_repair: "Cooling repair quote",
      ventilation_fix: "Ventilation fix",
      reinspection: "New inspection",
      water_fix: "Water testing & fixture fix",
      asthma_triggers: "Asthma-trigger cleanup",
      heating_repair: "Heating repair"
    }[type] || "";
  }
  function typedIssues(s) {
    if (!s) return [];
    const tone = tierOf(s);
    const rows = [];
    if (tone.heatSevere || tone.heatWatch) {
      rows.push({ type: "cooling_repair", trade: "HVAC/cooling", label: "Request cooling repair quote", issue: tone.heatSevere ? "Too hot in class today" : "Classrooms are getting hot" });
    }
    const boiler = s.building_systems && s.building_systems["Boiler / heating plant"];
    const cold = s.heat && s.heat.tempHigh != null && s.heat.tempHigh < 65 && !tone.heatWatch && !tone.heatSevere;
    if (cold || (boiler && boiler !== "Good")) {
      rows.push({ type: "heating_repair", trade: "boiler/HVAC", label: "Request heating repair", issue: "Heating or the boiler needs a repair" });
    }
    if (tone.airSevere || tone.airWatch) {
      rows.push({ type: "ventilation_fix", trade: "HVAC/ventilation & air balancing", label: "Request ventilation fix", issue: tone.airSevere ? "Classroom air needs action" : "Classroom air needs a look" });
    }
    if (s.buildbps) {
      rows.push({ type: "reinspection", trade: "mechanical/IAQ inspector or test & balance firm", label: "Request a new inspection", issue: "This hasn't been checked since 2015" });
    }
    if (tone.waterSevere || (s.water && s.water.state === "issue")) {
      rows.push({ type: "water_fix", trade: "plumbing / certified lab", label: "Request water testing & fixture fix", issue: "A fountain needs a repair" });
    }
    if (s.asthma && (tone.asthmaSevere || tone.asthmaWatch)) {
      rows.push({ type: "asthma_triggers", trade: "IAQ / pest / mold remediation", label: "Request asthma-trigger cleanup", issue: "Asthma is high in this building" });
    }
    return rows;
  }
  function issueRequestType(issue) {
    const title = ((issue && issue.title) || "").toLowerCase();
    if (/cold|boiler/.test(title)) return "heating_repair";
    if (/hot|heat|warm/.test(title)) return "cooling_repair";
    if (/stuffy|air|co2|ventilat/.test(title)) return "ventilation_fix";
    if (/fountain|water|lead/.test(title)) return "water_fix";
    if (/asthma/.test(title)) return "asthma_triggers";
    if (/inspect|check/.test(title)) return "reinspection";
    return "";
  }
  function routerCard(req) {
    if (!req) return "";
    const title = requestTitle(req.request_type) || req.issue;
    if (req.status === "researching" || !(req.builders || []).length) {
      return '<article class="router"><p>' + esc(title) + " — researching builders…</p></article>";
    }
    const cards = (req.builders || []).map((builder, index) => {
      if (builder.status === "skipped") return "";
      const editing = state.routerEdit === req.id + ":" + index;
      const letter = builder.letter || {};
      const letterHtml = editing
        ? '<label class="note">Letter<textarea id="router-letter">' + shown(letter.body || "") + "</textarea></label>"
        : '<details class="evidence"><summary>Quote request</summary><p>' + esc(letter.subject || "") + "</p><p class=\"draft\">" + shown(letter.body || "") + "</p></details>";
      const sent = builder.status === "sent" ? '<p class="note">Sent.</p>' : "";
      const actions = builder.status === "sent" ? "" : pilotButtons([
        { act: "router-edit", request: req.id, index: index, label: "Edit" },
        { act: "router-send", request: req.id, index: index, label: "Approve & send", suggest: true },
        { act: "router-skip", request: req.id, index: index, label: "Skip" }
      ]);
      return '<article class="router"><p><strong>' + esc(builder.name) + "</strong></p><p>" + shown(builder.why || "") + "</p>" +
        (safeUrl(builder.source_url) ? '<p><a href="' + esc(safeUrl(builder.source_url)) + '" target="_blank" rel="noopener">Source</a></p>' : "") +
        (builder.email || builder.phone ? "" : '<p class="note">No phone or email is published for this firm.</p>') +
        letterHtml + sent + actions + "</article>";
    }).join("");
    const rawCredit = String(req.researched_by || "");
    const credit = !rawCredit || rawCredit === "Kindred AI Bot" || /Bot\s*·[^)]*Kindred router/i.test(rawCredit)
      ? "Kindred AI Bot researched these builders"
      : "Researched by " + rawCredit;
    return '<p><strong>' + esc(title) + '</strong></p><p class="note">' + esc(credit) + "</p>" + cards;
  }
  function routerBlock(s, suggestType) {
    if (!s) return "";
    const mine = repairsFor(s.id);
    const openType = {};
    mine.forEach((item) => {
      if (item.status !== "sent" && item.request_type) openType[item.request_type] = true;
    });
    const buttons = typedIssues(s).filter((row) => !openType[row.type]).map((row) =>
      pilotButtons([{
        act: "router",
        school: s.id,
        topic: row.issue,
        type: row.type,
        trade: row.trade,
        label: row.label,
        suggest: row.type === suggestType
      }])
    ).join("");
    return buttons + mine.map(routerCard).join("");
  }
  function staleBlock(s) {
    if (!s || !s.buildbps || state.mode === "parent") return "";
    const year = "2015";
    const vent = s.buildbps.vent || "not rated";
    const note = "Ventilation was " + vent + ". Air quality was " + (s.buildbps.aq || "not rated") + ".";
    let buttons;
    if (state.mode === "admin") {
      const issue = issuesFor(s.id)[0];
      buttons = pilotButtons([
        { act: "fix", school: s.id, topic: "Schedule a re-inspection of ventilation at " + s.name + ". Last check was " + year + ".", label: "Schedule re-inspection", suggest: true },
        { act: issue ? "budget" : "fix", issue: issue && issue.id, school: s.id, topic: "Approve priority and budget for ventilation at " + s.name + ".", label: "Approve priority and budget" },
        { act: issue ? "assign" : "fix", issue: issue && issue.id, school: s.id, topic: "Assign a builder for the ventilation work at " + s.name + ".", label: "Assign a builder" }
      ]);
    } else if (state.mode === "builder") {
      const issue = issuesFor(s.id)[0];
      buttons = pilotButtons([
        { act: "fix", school: s.id, issue: issue && issue.id, topic: "Inspect " + s.name + " and draft a quote for ventilation. Last check was " + year + ".", label: "Inspect and draft a quote", suggest: true },
        { act: issue && issue.suggested === "done" ? "done" : "fix", issue: issue && issue.id, school: s.id, topic: "Mark the ventilation work done at " + s.name + " and record the new reading.", label: "Mark done with a photo and a new reading" }
      ]);
    } else {
      buttons = flowSlot(s, "stale");
    }
    return '<article class="verdict watch"><p class="verdict-line">Keep an eye on it: this hasn\'t been checked since ' + year + '.</p><p>' + esc(note) + "</p>" + buttons + "</article>";
  }
  function schoolButtons(issue) {
    if (issue.suggested === "approve" && (issue.draftAction === "repair" || issue.draftAction === "fixed" || issue.draftAction === "tell")) {
      return approveCard(issue);
    }
    return pilotButtons([
      { act: "tell", issue: issue.id, label: "Tell parents", suggest: issue.suggested === "tell" },
      { act: "fixed", issue: issue.id, label: "Mark fixed", suggest: issue.suggested === "fixed" }
    ]);
  }
  function verdictPill(s) {
    const tone = tierOf(s);
    const cls = tone.tier === "severe" ? "pill-in_progress" : tone.tier === "yellow" ? "pill-sent" : "pill-done";
    return '<span class="pill ' + cls + '">' + esc(plainStatus(s).label) + "</span>";
  }
  function repairFor(kind) {
    return {
      heat: { type: "cooling_repair", trade: "HVAC/cooling", issue: "Classroom heat" },
      air: { type: "ventilation_fix", trade: "HVAC/ventilation & air balancing", issue: "Classroom air" },
      asthma: { type: "asthma_triggers", trade: "IAQ / pest / mold remediation", issue: "Asthma triggers" },
      water: { type: "water_fix", trade: "plumbing / certified lab", issue: "Drinking water" },
      check: { type: "reinspection", trade: "mechanical/IAQ inspector or test & balance firm", issue: "Ventilation inspection" }
    }[kind];
  }
  function slideActions(s, kind) {
    const card = "role-" + kind;
    if (state.flow && state.flow.school === s.id && (!state.flow.card || state.flow.card === card)) {
      if (!state.flow.card) state.flow.card = card;
      return flowSlot(s, card);
    }
    const repair = repairFor(kind);
    const issue = issuesFor(s.id)[0];
    return pilotButtons([
      { act: "flow-start", kind: "tell", card: card, school: s.id, label: "Respond to parent", suggest: true },
      { act: "router", school: s.id, type: repair.type, trade: repair.trade, topic: repair.issue + " at " + s.name, label: "Request repair/quote" },
      { act: issue ? "fixed" : "tell", issue: issue && issue.id, school: s.id, topic: "Update the status for " + s.name + ".", label: "Update status" }
    ]);
  }
  function adminDetails(s, key) {
    if (state.mode !== "admin") return "";
    const learned = (LEARN || []).filter((p) => p.status === "pending").slice(0, 1).map((p) => "<p>" + esc(p.summary) + "</p>").join("") || "<p class=\"note\">What the bots learned: nothing is waiting.</p>";
    return '<details class="admin-details"><summary>Admin details</summary><p class="note">Source: TerraBase, MassDEP nurse file, BPS water tables, BuildBPS.</p>' + fb(s.id + ":" + key) + learned + "</details>";
  }
  function roleSlide(s, level, icon, title, facts, kind) {
    return {
      level: level,
      html: '<article class="verdict ' + level + '" tabindex="0" role="region" aria-label="' + esc(title || "School details") + '"><p class="verdict-line"><span class="vic" aria-hidden="true">' + icon + "</span>" + esc(title) + "</p>" +
        facts + slideActions(s, kind) + adminDetails(s, kind) + "</article>"
    };
  }
  function requestsSlide(s) {
    const ids = [s.id].concat((s.buildings || []).map((b) => b.id));
    const care = (CARE || []).filter((item) => ids.indexOf(item.school_code) >= 0);
    const repairs = repairsFor(s.id);
    const n = care.length + repairs.length;
    const rows = care.slice(0, 4).map((item) => "<p><strong>" + esc(item.title) + "</strong> " + statusPill(item.status) + "</p>").join("") +
      repairs.slice(0, 3).map((item) => "<p><strong>" + esc(requestTitle(item.request_type) || item.issue) + "</strong> " + statusPill(item.status) + "</p>").join("");
    return { level: "watch", html: '<article class="verdict" tabindex="0" role="region" aria-label="Requests"><p class="verdict-line">Requests (' + n + ")</p>" + (rows || '<p class="note">No requests yet.</p>') + "</article>" };
  }
  function roleCarousel(s) {
    const tone = tierOf(s);
    const slides = [];
    if (s.heat && (s.heat.tempHigh != null || s.heat.tempMed != null)) {
      const level = tone.heatSevere ? "bad" : tone.heatWatch ? "watch" : "good";
      const high = rnd(classTemp(s));
      const title = level === "bad" ? "Too hot in class today" : level === "watch" ? "Keep an eye on the heat" : "Temperature is good today";
      const facts = "<p>" + (level === "good" ? "Classrooms stayed around " + rnd(s.heat.tempMed) + "°F." : "Some classrooms hit " + high + "°F. Above " + T.heat.watchF + "°F is too hot.") + "</p>";
      slides.push(roleSlide(s, level, "Heat", title, facts, "heat"));
    }
    if (s.air && (s.air.co2Med != null || s.air.co2High != null)) {
      const level = tone.airSevere ? "bad" : tone.airWatch ? "watch" : "good";
      const title = level === "good" ? "Air is good today" : level === "watch" ? "Keep an eye on the air" : "Air needs action";
      const facts = "<p>Classroom air is " + rnd(s.air.co2Med || s.air.co2High) + " ppm. Stuffy starts at " + T.air.co2Watch + ".</p>";
      slides.push(roleSlide(s, level, "Air", title, facts, "air"));
    }
    if (s.asthma && s.asthma.prev != null) {
      const level = tone.asthmaSevere ? "bad" : tone.asthmaWatch ? "watch" : "good";
      const title = level === "good" ? "Asthma looks usual" : level === "watch" ? "Keep an eye on asthma" : "Asthma needs action";
      const facts = "<p>" + rnd(s.asthma.prev) + "% of students in the nurse file have asthma. The state average is " + T.stateAsthmaAverage + "%.</p>";
      slides.push(roleSlide(s, level, "Asthma", title, facts, "asthma"));
    }
    if (s.water) {
      const hidden = waterHidden(s);
      const level = hidden ? "watch" : tone.waterSevere ? "bad" : tone.waterWatch ? "watch" : "good";
      const title = hidden ? "Water is not public yet" : level === "bad" ? "Water needs action" : level === "watch" ? "Keep an eye on the water" : "Water is good today";
      const facts = "<p>" + (hidden ? "The fountain table is not in the public file." : "The highest lead we have is " + (s.water.leadPpb == null ? "not listed" : rnd(s.water.leadPpb) + " µg/L") + ".") + "</p>";
      slides.push(roleSlide(s, level, "Water", title, facts, "water"));
    }
    if (s.buildbps) {
      const facts = "<p>Last visit was 2015. Ventilation was " + esc(s.buildbps.vent || "not rated") + ".</p>";
      slides.push(roleSlide(s, "watch", "Check", "This hasn't been checked since 2015", facts, "check"));
    }
    const rank = { bad: 0, watch: 1, good: 2 };
    slides.sort((a, b) => rank[a.level] - rank[b.level]);
    slides.push(requestsSlide(s));
    return issueCarousel(slides, { name: s.name, pill: verdictPill(s) });
  }
  function rolePanel(micro, s, citywide) {
    return '<button type="button" class="close" id="panel-close">Close</button><p class="micro">' + esc(micro) +
      (citywide ? ' <button type="button" class="textish" data-act="citywide">All schools</button>' : "") + "</p>" +
      (state.banner ? '<p class="note">' + esc(state.banner) + "</p>" : "") + schoolFacts(s) + roleCarousel(s);
  }
  function schoolPanel() {
    const s = byId(state.selected || state.mySchool || LIFE.demoSchoolId);
    if (!s) return "";
    return rolePanel("School Admin", s, false);
  }
  function adminButtons(issue) {
    const waiting = (LEARN || []).find((p) => p.status === "pending");
    if (issue && issue.suggested === "approve" && (issue.draftAction === "budget" || issue.draftAction === "assign")) {
      return approveCard(issue);
    }
    const buttons = [];
    if (issue && issue.status !== "done") {
      buttons.push({ act: "budget", issue: issue.id, label: "Approve priority and budget", suggest: issue.suggested === "budget" });
      buttons.push({ act: "assign", issue: issue.id, label: "Assign a builder", suggest: issue.suggested === "assign" });
    }
    if (waiting) buttons.push({ act: "learn", learn: waiting.id, label: "Approve what Kindred AI Bots learned", suggest: !issue });
    return buttons.length ? pilotButtons(buttons) : '<p class="note">Nothing is waiting on you.</p>';
  }
  function learnedBlock() {
    const rows = LEARN || [];
    const body = rows.length
      ? rows.slice(0, 3).map((p) =>
        "<p><strong>" + esc(p.summary) + "</strong></p>" +
        (p.detail ? "<p>" + esc(p.detail) + "</p>" : "") +
        (p.reason ? '<p class="note">' + esc(p.reason) + "</p>" : "") +
        (p.status === "pending"
          ? '<div class="actions"><button type="button" class="dark" data-learn="' + esc(p.id) + '">Approve</button><button type="button" class="light" data-reject="' + esc(p.id) + '">Reject</button></div>'
          : '<p class="note">' + esc(p.status_label || (p.status ? p.status.charAt(0).toUpperCase() + p.status.slice(1) : "")) + "</p>")
      ).join("")
      : "<p>Nothing proposed yet.</p>";
    return '<div class="block"><h3>Kindred AI Bots</h3>' + body + "</div>";
  }
  function adminPanel() {
    const top = (DATA.boston || []).slice().sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, 10);
    const requests = openRequests();
    const picked = state.selected ? byId(state.selected) : null;
    const focus = picked ? (issuesFor(picked.id)[0] || requests[0]) : requests[0];
    const list = top.map((s) => '<button type="button" class="rank-btn" data-open="' + esc(s.id) + '">' + esc(s.name) +
      "<small>" + esc(plainStatus(s).label) + "</small></button>").join("");
    const reqs = requests.length
      ? requests.slice(0, 5).map((item) => "<p><strong>" + esc(item.schoolName) + "</strong><br>" + esc(item.statusLine) + "</p>").join("")
      : "<p>No open request yet.</p>";
    if (picked) return rolePanel("District Admin", picked, true);
    return panelShell(
      "District Admin",
      "Citywide",
      requests.length ? "Open requests are waiting" : "Nothing is waiting on you",
      focus ? focus.schoolName + ". " + focus.statusLine : "The schools below are the ones to look at first.",
      adminButtons(focus) + learnedBlock() +
      '<div class="block inbox-scroll" id="admin-inbox"><h3>Inbox</h3><p class="note">Loading requests…</p></div>' +
      '<div class="block"><h3>Top 10 riskiest schools</h3>' + list + "</div>" +
      '<div class="block"><h3>Oldest open requests</h3>' + reqs + "</div>"
    );
  }
  function builderButtons(issue) {
    if (issue.suggested === "approve" && (issue.draftAction === "quote" || issue.draftAction === "done" || issue.draftAction === "recheck")) {
      return approveCard(issue);
    }
    const photo = issue.suggested === "done"
      ? '<p class="note">Add a photo if you have one.</p><input id="job-photo" type="file" accept="image/*">'
      : "";
    return photo + pilotButtons([
      { act: "quote", issue: issue.id, label: "Draft quote", suggest: issue.suggested === "quote" },
      { act: "done", issue: issue.id, label: "Mark done and add a photo", suggest: issue.suggested === "done" },
      { act: "recheck", issue: issue.id, label: "Request a re-check", suggest: issue.suggested === "recheck" }
    ]);
  }
  function builderProfile() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem("hs-builder-profile") || "{}"); } catch (e) { /* private mode */ }
    return {
      name: saved.name || "P.J. Kennedy & Sons",
      trades: saved.trades || "HVAC, plumbing/water, electrical",
      area: saved.area || "Boston and nearby",
      photo: saved.photo || ""
    };
  }
  function businessCard() {
    const profile = builderProfile();
    if (state.editBusiness) {
      return '<article class="verdict"><p class="verdict-line">Your business</p>' +
        '<label class="note">Name<input id="biz-name" value="' + esc(profile.name) + '"></label>' +
        '<label class="note">Trades<input id="biz-trades" value="' + esc(profile.trades) + '"></label>' +
        '<label class="note">Service area<input id="biz-area" value="' + esc(profile.area) + '"></label>' +
        pilotButtons([{ act: "save-business", label: "Save profile", suggest: true }]) + "</article>";
    }
    return '<article class="verdict"><p class="verdict-line">Your business</p><p><strong>' + esc(profile.name) + "</strong></p>" +
      "<p>" + esc(profile.trades) + "</p><p class=\"note\">" + esc(profile.area) + "</p>" +
      (profile.photo ? '<img class="job-photo" alt="" src="' + esc(profile.photo) + '">' : '<p class="note">No photo yet.</p>') +
      pilotButtons([{ act: "edit-business", label: "Edit profile" }]) + "</article>";
  }
  function jobCard(job, openJob) {
    return '<article class="req"><p><strong>' + esc(job.schoolName) + "</strong> " + (openJob ? '<span class="pill pill-sent">Open</span>' : '<span class="pill pill-in_progress">Assigned</span>') + "</p>" +
      "<p>" + esc(job.title) + "</p><p class=\"note\">" + esc(job.builder || "No builder yet") + " · " + esc(job.statusLine || statusLabel(job.status)) + "</p>" +
      builderButtons(job) + "</article>";
  }
  function builderPanel() {
    const jobs = builderJobs();
    const assigned = jobs.filter((job) => job.builder);
    const open = jobs.filter((job) => !job.builder);
    const quote = !state.quoteDraft ? "" : state.quoteDraft.status === "sent"
      ? '<article class="verdict"><p class="note">Drafted by Kindred AI Bot</p><p><strong>' + esc(state.quoteDraft.subject || "") + '</strong></p><p class="draft">' + esc(state.quoteDraft.body || "") + "</p>" + pilotButtons([{ act: "quote-resend", label: "Edit & resend" }]) + "</article>"
      : '<article class="verdict"><p class="note">Drafted by Kindred AI Bot</p><label class="note">Subject<input id="quote-subject" value="' + esc(state.quoteDraft.subject || "") + '"></label><label class="note">Quote<textarea id="quote-body">' + esc(state.quoteDraft.body || "") + "</textarea></label>" + pilotButtons([{ act: "quote-save", label: "Save" }, { act: "quote-send", label: "Approve & send", suggest: true }]) + "</article>";
    const lists = quote + '<div class="block inbox-scroll" id="builder-care"><h3>Quotes</h3><p class="note">Loading jobs…</p></div>' +
      '<div class="block"><h3>Assigned</h3>' + (assigned.map((job) => jobCard(job, false)).join("") || "<p>No assigned job yet.</p>") + "</div>" +
      '<div class="block"><h3>Open jobs</h3>' + (open.map((job) => jobCard(job, true)).join("") || "<p>No open job yet.</p>") + "</div>";
    const picked = state.selected ? byId(state.selected) : null;
    if (picked) {
      const sensor = plainStatus(picked);
      return panelShell("Builder", picked.name, sensor.label, sensor.why, schoolFacts(picked) + evidenceBlock(picked) + '<p><button type="button" class="textish" data-act="citywide">All jobs</button></p>' + businessCard() + lists);
    }
    const lead = assigned[0] || open[0];
    return panelShell(
      "Builder",
      builderProfile().name,
      lead ? lead.title : "Jobs are on the way",
      lead ? (lead.schoolName + ". " + (lead.statusLine || "")) : "Assigned and open work shows up here.",
      businessCard() + lists
    );
  }
  function renderPanel() {
    const el = document.getElementById("panel");
    if (state.hidePanel) { el.hidden = true; return; }
    const html = state.mode === "admin" ? adminPanel()
      : state.mode === "builder" ? builderPanel()
      : state.mode === "school" ? schoolPanel()
      : parentPanel();
    if (!html) { el.hidden = true; return; }
    el.hidden = false;
    el.innerHTML = html;
    bindCarousel();
  }
  function bindCarousel() {
    const scroller = document.getElementById("issue-carousel");
    if (!scroller) return;
    const sync = () => {
      const card = scroller.firstElementChild;
      if (!card) return;
      const step = card.getBoundingClientRect().width + 8;
      const index = Math.round(scroller.scrollLeft / Math.max(step, 1));
      document.querySelectorAll("[data-dot]").forEach((dot) => {
        const on = Number(dot.dataset.dot) === index;
        dot.setAttribute("aria-selected", String(on));
        dot.setAttribute("aria-current", String(on));
      });
    };
    scroller.addEventListener("scroll", sync, { passive: true });
    scroller.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      if (event.target && (event.target.tagName === "INPUT" || event.target.tagName === "TEXTAREA")) return;
      event.preventDefault();
      const step = scroller.firstElementChild.getBoundingClientRect().width + 8;
      scroller.scrollBy({ left: event.key === "ArrowRight" ? step : -step, behavior: "smooth" });
    });
    sync();
  }
  function renderRank() {
    const el = document.getElementById("rank");
    if (el) el.hidden = true;
  }

  function paintChrome() {
    document.getElementById("region-boston").setAttribute("aria-selected", String(state.region === "boston"));
    document.getElementById("region-ma").setAttribute("aria-selected", String(state.region === "ma"));
    ["parent", "school", "admin", "builder"].forEach((mode) => {
      const btn = document.getElementById("mode-" + mode);
      if (btn) btn.setAttribute("aria-pressed", String(state.mode === mode));
    });
    document.querySelectorAll("[data-filter]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(state.filters.has(btn.dataset.filter)));
    });
    const chip = document.getElementById("role-chip");
    if (chip) {
      const name = { parent: "Parent", school: "School Admin", builder: "Builder", admin: "District Admin" }[state.mode] || "Parent";
      const mine = scopeIds();
      const extra = mine && (state.mode === "parent" || state.mode === "school")
        ? " · " + mine.length + (mine.length === 1 ? " school" : " schools")
        : "";
      chip.textContent = "Viewing as " + name + extra + " · change";
    }
    const learned = document.getElementById("learned");
    if (learned) learned.hidden = true;
    paintMenu();
    paintDisclaimer();
  }
  function paintMenu() {
    const parentish = state.mode === "parent" || state.mode === "school";
    const yours = document.getElementById("your-schools");
    const layers = document.getElementById("layer-toggles");
    const count = document.getElementById("count");
    const refresh = document.getElementById("refresh-air");
    if (yours) yours.hidden = !parentish;
    if (layers) layers.hidden = parentish;
    if (count) count.hidden = parentish;
    if (refresh) refresh.hidden = state.mode !== "admin";
    const box = document.getElementById("school-chips");
    const ids = parentish ? ((state.scope && state.scope[state.mode]) || []) : [];
    if (box) {
      box.innerHTML = ids.map((id) => {
        const school = byId(id);
        return '<button type="button" class="school-chip" data-open="' + esc(id) + '">' + esc(school ? school.name : id) + "</button>";
      }).join("") || '<p class="note">Pick at least one school.</p>';
    }
    const toggle = document.getElementById("show-others");
    if (toggle) toggle.checked = !!state.showOthers;
  }
  function paintDisclaimer() {
    const el = document.getElementById("disclaimer");
    if (!el) return;
    el.textContent = state.mode === "admin"
      ? "Public readings, plus a few sample files labeled as such. Not BPS policy. Not medical advice. A child’s asthma note stays on this device."
      : "Public readings. Not medical advice. Your child’s asthma note stays on this device.";
  }

  function redraw() {
    paintChrome();
    drawMarkers();
    renderPanel();
    renderRank();
  }

  function placeUrl() {
    const params = new URLSearchParams(location.search);
    if (state.mode) params.set("role", state.mode);
    if (state.selected) params.set("school", state.selected);
    else params.delete("school");
    if (state.flow && state.flow.request) {
      params.set("request", String(state.flow.request.id));
      params.set("step", state.flow.phase || "draft");
      if (state.flow.card) params.set("card", state.flow.card);
    } else {
      params.delete("request");
      params.delete("step");
      params.delete("card");
    }
    const query = params.toString();
    const path = location.pathname && location.pathname !== "about:blank" ? location.pathname : "/map/";
    return path + (query ? "?" + query : "");
  }
  function rememberPlace(push) {
    const next = placeUrl();
    if (!next || next.indexOf("about:") === 0) return;
    const current = location.pathname + location.search;
    if (next === current) return;
    const data = {
      school: state.selected,
      role: state.mode,
      request: state.flow && state.flow.request ? state.flow.request.id : null,
      step: state.flow ? state.flow.phase : null,
      card: state.flow ? state.flow.card : null
    };
    if (push) history.pushState(data, "", next);
    else history.replaceState(data, "", next);
  }
  function clampFlowStep(step, status) {
    if (status === "drafting") return "draft";
    if (status) return "sent";
    return step === "sent" ? "sent" : "draft";
  }
  function restoreFlow(request, step, card) {
    if (!request || !step) {
      state.flow = null;
      return;
    }
    state.flow = {
      card: card || "",
      school: request.school_code,
      kind: request.action,
      phase: clampFlowStep(step, request.status),
      draft: request.draft || "",
      subject: (request.message && request.message.subject) || request.title || "",
      recipient: request.recipient || "",
      request: request,
      message: request.message || null
    };
  }
  function revealFlow() {
    if (!state.flow) return;
    const run = () => {
      const field = document.getElementById("flow-subject") || document.getElementById("flow-draft") || document.querySelector(".sent-row");
      if (!field || !field.scrollIntoView) return;
      const card = field.closest ? field.closest(".verdict") : null;
      if (card && card.scrollIntoView) card.scrollIntoView({ inline: "nearest", block: "nearest" });
      field.scrollIntoView({ block: "center", inline: "nearest" });
    };
    run();
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
  }
  function open(id, push) {
    const s = byId(id);
    if (!s) return;
    const box = document.getElementById("hits");
    if (box) box.remove();
    state.hidePanel = false;
    state.selected = id;
    drawMarkers();
    MapStyle.flyTo(s.lat, s.lon);
    renderPanel();
    renderRank();
    revealFlow();
    rememberPlace(push !== false);
  }

  function loadLearned() {
    const el = document.getElementById("learned-body");
    if (!el) return;
    fetch("/api/learn").then((r) => r.json()).then((data) => {
      const rows = data.proposals || [];
      LEARN = rows;
      if (state.mode === "admin") renderPanel();
      if (!rows.length) {
        el.innerHTML = data.bot
          ? "<p>Nothing proposed yet.</p>"
          : "<p>Nothing proposed yet. Two Wrong marks on heat or air will suggest a line.</p>";
        return;
      }
      el.innerHTML = rows.slice(0, 3).map((p) =>
        "<p><strong>" + esc(p.summary) + "</strong></p>" +
        (p.detail ? "<p>" + esc(p.detail) + "</p>" : "") +
        (p.reason ? "<p class=\"note\">" + esc(p.reason) + "</p>" : "") +
        (p.status === "pending"
          ? '<div class="actions"><button type="button" class="dark" data-learn="' + esc(p.id) + '">Approve</button><button type="button" class="light" data-reject="' + esc(p.id) + '">Reject</button></div>'
          : '<p class="note">' + esc(p.status_label || (p.status ? p.status.charAt(0).toUpperCase() + p.status.slice(1) : "")) + "</p>")
      ).join("");
    }).catch(() => { el.textContent = "The learning log is not reachable."; });
  }
  function bootMap() {
    map = MapStyle.mount("map");
    legend();
    redraw();
  }

  let rolePicked = false;
  function openWho() {
    const dlg = document.getElementById("who");
    if (!dlg) return;
    rolePicked = false;
    document.body.classList.add("who-open");
    if (!dlg.open) dlg.showModal();
  }
  function pickRole(mode) {
    rolePicked = true;
    state.mode = mode;
    hadSavedRole = true;
    try { localStorage.setItem("hs-role", mode); } catch (e) { /* private mode */ }
    const dlg = document.getElementById("who");
    if (dlg && dlg.open) dlg.close();
    paintChrome();
    redraw();
    rememberPlace();
    if ((mode === "parent" || mode === "school") && !(scopeIds() || []).length) openSchools();
    else fitScope();
  }
  function scopePoints() {
    const ids = scopeIds() || [];
    return ids.map(byId).filter((s) => s && typeof s.lat === "number").map((s) => ({ lon: s.lon, lat: s.lat }));
  }
  function fitScope() {
    const points = scopePoints();
    if (points.length && window.MapStyle && MapStyle.fitSchools) MapStyle.fitSchools(points);
  }
  function openSchools() {
    const dlg = document.getElementById("schools-pick");
    if (!dlg || state.mode === "admin" || state.mode === "builder") return;
    state.scopeDraft = ((state.scope && state.scope[state.mode]) || []).slice();
    const title = document.getElementById("schools-title");
    if (title) title.textContent = state.mode === "school" ? "Which school(s) do you manage?" : "Which school(s) do your kids go to?";
    const box = document.getElementById("schools-q");
    if (box) box.value = "";
    renderSchoolPicker("");
    if (!dlg.open) dlg.showModal();
  }
  function renderSchoolPicker(query) {
    const picks = document.getElementById("schools-picks");
    const hits = document.getElementById("schools-hits");
    if (!picks || !hits) return;
    const chosen = state.scopeDraft || [];
    picks.innerHTML = chosen.map((id) => {
      const s = byId(id);
      return '<button type="button" data-unpick="' + esc(id) + '">' + esc(s ? s.name : id) + " ×</button>";
    }).join("") || '<p class="note">None picked yet.</p>';
    const q = (query || "").trim().toLowerCase();
    const rows = schools().filter((s) => !q || (s.name || "").toLowerCase().includes(q)).slice(0, 8);
    hits.innerHTML = rows.map((s) => {
      const on = chosen.indexOf(s.id) >= 0;
      return '<button type="button" data-pick-school="' + esc(s.id) + '" aria-pressed="' + on + '">' + esc(s.name) + (on ? " · picked" : "") + "</button>";
    }).join("") || '<p class="note">No school with that name.</p>';
  }
  function saveSchools() {
    const mode = state.mode === "school" ? "school" : "parent";
    const ids = (state.scopeDraft || []).filter((id) => byId(id));
    if (!ids.length) return;
    state.scope[mode] = ids;
    try { localStorage.setItem("hs-scope", JSON.stringify(state.scope)); } catch (e) { /* private mode */ }
    if (mode === "parent") {
      state.childSchool = ids[0];
      try { localStorage.setItem("hs-child", ids[0]); } catch (e) { /* private mode */ }
    } else {
      state.mySchool = ids[0];
      try { localStorage.setItem("hs-my-school", ids[0]); } catch (e) { /* private mode */ }
    }
    state.selected = ids[0];
    state.hidePanel = false;
    const dlg = document.getElementById("schools-pick");
    if (dlg && dlg.open) dlg.close();
    redraw();
    fitScope();
  }
  const whoDlg = document.getElementById("who");
  if (whoDlg) {
    whoDlg.addEventListener("cancel", (event) => {
      if (!hadSavedRole) event.preventDefault();
    });
    whoDlg.addEventListener("close", () => {
      document.body.classList.remove("who-open");
    });
    whoDlg.addEventListener("click", (ev) => {
      if (ev.target === whoDlg && hadSavedRole) whoDlg.close();
    });
  }
  window.addEventListener("popstate", () => {
    if (!location.pathname || location.pathname === "about:blank") {
      history.pushState({ role: state.mode, school: state.selected }, "", "/map/");
    }
    const params = new URLSearchParams(location.search);
    const role = params.get("role");
    if (role === "parent" || role === "school" || role === "admin" || role === "builder") state.mode = role;
    const request = params.get("request") ? (CARE || []).find((item) => String(item.id) === String(params.get("request"))) : null;
    restoreFlow(request, params.get("step"), params.get("card"));
    const school = (request && request.school_code) || params.get("school");
    if (school && byId(school)) open(school, false);
    else {
      state.flow = null;
      state.hidePanel = true;
      state.selected = null;
      renderPanel();
      paintChrome();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    const bell = document.getElementById("bell-menu");
    if (bell && !bell.hidden) {
      bell.hidden = true;
      const button = document.getElementById("bell");
      if (button) button.setAttribute("aria-expanded", "false");
      return;
    }
    const panel = document.getElementById("panel");
    if (panel && !panel.hidden) {
      state.hidePanel = true;
      renderPanel();
    }
  });
  document.addEventListener("click", (event) => {
    const bell = document.getElementById("bell-menu");
    const wrap = document.querySelector(".bell-wrap");
    if (bell && !bell.hidden && wrap && !wrap.contains(event.target)) {
      bell.hidden = true;
      const button = document.getElementById("bell");
      if (button) button.setAttribute("aria-expanded", "false");
    }
    const panel = document.getElementById("panel");
    const map = document.getElementById("map");
    if (panel && !panel.hidden && map && map.contains(event.target)) {
      state.hidePanel = true;
      renderPanel();
    }
  });
  document.body.addEventListener("click", (event) => {
    const t = event.target.closest("button");
    if (!t) return;
    if (t.dataset.act) {
      t.disabled = true;
      t.setAttribute("aria-busy", "true");
      state.busyButton = t;
      setTimeout(() => {
        if (!state.holdButton && state.busyButton === t) {
          t.disabled = false;
          t.removeAttribute("aria-busy");
          state.busyButton = null;
        }
      }, 0);
    }
    if (t.dataset.car || t.dataset.dot != null) {
      const scroller = document.getElementById("issue-carousel");
      if (!scroller || !scroller.firstElementChild) return;
      const step = scroller.firstElementChild.getBoundingClientRect().width + 8;
      const index = t.dataset.dot != null ? Number(t.dataset.dot) : Math.round(scroller.scrollLeft / step) + (t.dataset.car === "next" ? 1 : -1);
      scroller.scrollTo({ left: index * step, behavior: "smooth" });
      return;
    }
    if (t.id === "bell") {
      const menu = document.getElementById("bell-menu");
      if (!menu) return;
      const open = menu.hidden;
      menu.hidden = !open;
      t.setAttribute("aria-expanded", String(open));
      if (open) renderBellMenu();
      return;
    }
    if (t.dataset.note) {
      openNotice(t.dataset.note, t.dataset.message);
      return;
    }
    if (t.id === "drawer-close") {
      state.drawer = null;
      renderDrawer();
      return;
    }
    if (t.id === "role-chip") {
      openWho();
      return;
    }
    if (t.id === "schools-change") {
      openSchools();
      return;
    }
    if (t.id === "schools-save") {
      saveSchools();
      return;
    }
    if (t.id === "schools-role") {
      const dlg = document.getElementById("schools-pick");
      if (dlg && dlg.open) dlg.close();
      openWho();
      return;
    }
    if (t.dataset.unpick) {
      state.scopeDraft = (state.scopeDraft || []).filter((id) => id !== t.dataset.unpick);
      renderSchoolPicker((document.getElementById("schools-q") || {}).value || "");
      return;
    }
    if (t.dataset.pickSchool) {
      const id = t.dataset.pickSchool;
      const cur = state.scopeDraft || [];
      state.scopeDraft = cur.indexOf(id) >= 0 ? cur.filter((item) => item !== id) : cur.concat([id]);
      renderSchoolPicker((document.getElementById("schools-q") || {}).value || "");
      return;
    }
    if (t.dataset.pick) {
      pickRole(t.dataset.pick);
      return;
    }
    if (t.dataset.region) {
      state.region = t.dataset.region;
      state.selected = null;
      redraw();
      MapStyle.fit(state.region);
    } else if (t.dataset.mode) {
      state.mode = t.dataset.mode;
      state.hidePanel = false;
      state.banner = "";
      try { localStorage.setItem("hs-role", state.mode); } catch (e) { /* private mode */ }
      redraw();
    } else if (t.dataset.filter) {
      if (state.filters.has(t.dataset.filter)) state.filters.delete(t.dataset.filter);
      else state.filters.add(t.dataset.filter);
      redraw();
    } else if (t.dataset.open) open(t.dataset.open);
    else if (t.dataset.fb) {
      state.feedback[t.dataset.fb] = t.dataset.v;
      const schoolId = state.selected || "";
      api("/api/feedback", { schoolId: schoolId, target: t.dataset.fb, verdict: t.dataset.v }).then(() => {
        log("Feedback " + t.dataset.v + " saved.");
        renderPanel();
        loadLearned();
      }).catch(() => {
        log("Feedback " + t.dataset.v + " kept on this page. The store did not answer.");
        renderPanel();
      });
    } else if (t.id === "panel-close") {
      state.hidePanel = true;
      state.selected = null;
      renderPanel();
    } else if (t.dataset.act) {
      onPilot(t);
    } else if (t.id === "act-alert") {
      const id = state.selected;
      const email = (document.getElementById("alert-email") || {}).value || "";
      api("/api/bots/alert", { schoolId: id, email: email, asthma: state.asthma }).then((d) => {
        state.alerts.add(id);
        rememberDraft(id, "alert", d, email);
        log("Alert drafted for " + byId(id).name + ". Approve it to log the send.");
        renderPanel();
      }).catch((err) => { log(err.message); renderPanel(); });
    } else if (t.id === "act-alert-approve") {
      approveDraft(state.selected, "alert");
    } else if (t.id === "act-records" || t.id === "act-504") {
      state.letterKind = t.id === "act-504" ? "plan504" : "records";
      const s = byId(state.selected);
      api("/api/bots/letter", { schoolId: s.id, kind: state.letterKind }).then((d) => {
        state.letterDraft = d;
        document.getElementById("letter-title").textContent = state.letterKind === "plan504" ? "504 letter" : "Records letter";
        document.getElementById("letter-body").innerText = d.body;
        document.getElementById("letter-note").textContent = "Drafted by Kindred AI Bot. Approve to write the audit log. Nothing is emailed.";
        document.getElementById("letter").showModal();
      }).catch((err) => { log(err.message); renderPanel(); });
    } else if (t.id === "act-voice") {
      const id = state.selected;
      api("/api/bots/escalate", { schoolId: id }).then((d) => {
        rememberDraft(id, "escalate", d);
        log("Escalation drafted. Approve to log it.");
        renderPanel();
      }).catch((err) => { log(err.message); renderPanel(); });
    } else if (t.id === "act-voice-approve") {
      approveDraft(state.selected, "escalate");
    } else if (t.id === "act-draft") {
      const s = byId(state.selected);
      api("/api/bots/repair", { schoolId: s.id }).then((d) => {
        state.work[s.id] = { step: "drafted", text: d.body, id: d.id, via: d.via };
        log("Repair request drafted for " + s.name + ".");
        renderPanel();
      }).catch((err) => { log(err.message); renderPanel(); });
    } else if (t.id === "act-approve") {
      const w = state.work[state.selected];
      if (!w || !w.id) return;
      api("/api/drafts/" + w.id + "/approve").then(() => {
        w.step = "sent";
        log("Repair request approved and logged.");
        renderPanel();
      }).catch((err) => { log(err.message); renderPanel(); });
    } else if (t.id === "act-submit") {
      state.work[state.selected].step = "submitted";
      log("Repair request submitted to facilities for " + byId(state.selected).name + ".");
      renderPanel();
    } else if (t.id === "act-close") {
      state.work[state.selected].step = "closed";
      log("Repair request closed for " + byId(state.selected).name + ".");
      renderPanel();
    } else if (t.id === "act-fixed") {
      state.status[state.selected] = "fixed";
      log("Marked fixed for " + byId(state.selected).name + ". A person confirmed it.");
      renderPanel();
    } else if (t.id === "print") window.print();
    else if (t.id === "refresh-air") {
      t.disabled = true;
      t.textContent = "Refreshing";
      api("/api/refresh", {}).then(() => fetch("/api/schools").then((r) => r.json())).then((data) => {
        DATA.boston = data.boston;
        DATA.massachusetts = data.massachusetts;
        log("Air refreshed from " + (data.source || "cache") + ".");
        redraw();
      }).catch((err) => { log(err.message); }).finally(() => {
        t.disabled = false;
        t.textContent = "Refresh air";
      });
    } else if (t.dataset.learn) {
      api("/api/learn/" + t.dataset.learn + "/approve", {}).then((res) => {
        T = res.thresholds;
        legend();
        redraw();
        loadLearned();
        log("Rule approved. The map was scored again.");
      }).catch((err) => log(err.message));
    } else if (t.dataset.reject) {
      api("/api/learn/" + t.dataset.reject + "/reject", {}).then(() => {
        loadLearned();
        log("Proposal rejected. The lines stay as they are.");
      }).catch((err) => log(err.message));
    }
  });

  document.body.addEventListener("change", (event) => {
    if (event.target.id === "asthma-toggle") {
      state.asthma = event.target.checked;
      try { localStorage.setItem("hs-asthma", state.asthma ? "1" : "0"); } catch (e) { /* ignore */ }
      renderPanel();
    }
  });

  document.body.addEventListener("submit", (event) => {
    if (event.target.id === "sign-form") {
      event.preventDefault();
      const name = document.getElementById("sign-name").value.trim();
      if (!name) return;
      state.signed = { name: name, role: document.getElementById("sign-role").value };
      log("Priority list signed by " + name + ", " + state.signed.role + ".");
      renderRank();
      renderPanel();
    }
  });

  document.getElementById("letter-send").addEventListener("click", () => {
    const draft = state.letterDraft;
    if (!draft) return;
    api("/api/drafts/" + draft.id + "/approve").then(() => {
      document.getElementById("letter-note").textContent = "Approved and written to the audit log. Nothing was emailed.";
      log("Letter approved and logged.");
      renderPanel();
    }).catch((err) => {
      document.getElementById("letter-note").textContent = err.message;
    });
  });

  const q = document.getElementById("q");
  const showOthers = document.getElementById("show-others");
  if (showOthers) {
    showOthers.addEventListener("change", () => {
      state.showOthers = !!showOthers.checked;
      try { localStorage.setItem("hs-show-others", state.showOthers ? "1" : "0"); } catch (e) { /* private mode */ }
      redraw();
    });
  }
  const schoolSearch = document.getElementById("schools-q");
  if (schoolSearch) {
    schoolSearch.addEventListener("input", () => renderSchoolPicker(schoolSearch.value));
  }
  q.addEventListener("input", () => {
    state.query = q.value.trim().toLowerCase();
    let box = document.getElementById("hits");
    if (!state.query) { if (box) box.remove(); return; }
    const scope = scopeIds();
    const hits = schools().filter((s) => (!scope || scope.indexOf(s.id) >= 0) && (s.name || "").toLowerCase().includes(state.query)).slice(0, 8);
    if (!box) {
      box = document.createElement("div");
      box.id = "hits";
      box.className = "hits";
      q.parentElement.appendChild(box);
    }
    box.innerHTML = hits.map((s) => '<button type="button" data-open="' + esc(s.id) + '">' + esc(s.name) + "<br><small>" + esc(s.district || s.neighborhood || "") + "</small></button>").join("") || '<p class="note">No school with that name.</p>';
  });

  function api(path, body) {
    state.holdButton = true;
    return fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {})
    }).then((res) => res.ok ? res.json() : res.text().then((t) => {
      let msg = "That didn't go through. Please try again.";
      try {
        const parsed = JSON.parse(t);
        if (typeof parsed.detail === "string") msg = friendlyError(parsed.detail);
      } catch (e) { /* keep the friendly line */ }
      return Promise.reject(new Error(msg));
    })).catch((err) => {
      const text = String((err && err.message) || "");
      if (/failed to fetch|network|load failed|aborted/i.test(text)) {
        return Promise.reject(new Error("You're offline or the network is slow. Try again in a moment."));
      }
      return Promise.reject(err);
    }).finally(() => {
      state.holdButton = false;
      if (state.busyButton) {
        state.busyButton.disabled = false;
        state.busyButton.removeAttribute("aria-busy");
        state.busyButton = null;
      }
    });
  }
  function refreshRepairs() {
    return fetch("/api/repair-requests").then((r) => r.ok ? r.json() : { requests: [] }).then((data) => {
      REPAIRS = data.requests || [];
      redraw();
      if (REPAIRS.some((item) => item.status === "researching")) {
        clearTimeout(state.routerTimer);
        state.routerTimer = setTimeout(refreshRepairs, 4000);
      }
    }).catch(() => {});
  }
  function onRouter(t) {
    const act = t.dataset.act;
    if (act === "router-edit") {
      state.routerEdit = t.dataset.request + ":" + t.dataset.index;
      renderPanel();
      return;
    }
    if (act === "router-skip") {
      api("/api/repair-requests/" + t.dataset.request + "/builders/" + t.dataset.index + "/skip", {}).then(() => refreshRepairs());
      return;
    }
    if (act === "router-send") {
      const box = document.getElementById("router-letter");
      const letter = box ? { body: box.value } : null;
      api("/api/repair-requests/" + t.dataset.request + "/builders/" + t.dataset.index + "/send", { letter: letter }).then((res) => {
        state.routerEdit = "";
        if (res.mailto) window.location.href = res.mailto;
        log("Repair request sent. Your mail app has the letter.");
        return refreshRepairs().then(refreshLife);
      }).catch((err) => { state.banner = err.message; renderPanel(); });
      return;
    }
    const schoolId = t.dataset.school || state.selected || state.mySchool || LIFE.demoSchoolId;
    const school = byId(schoolId);
    api("/api/repair-requests", {
      school_code: schoolId,
      issue: t.dataset.topic || "Repair",
      evidence: school ? (school.name + ". " + plainStatus(school).why) : "",
      request_type: t.dataset.type || "",
      trade: t.dataset.trade || ""
    }).then(() => {
      log("Kindred router is researching builders.");
      return refreshRepairs();
    }).catch((err) => { state.banner = err.message; renderPanel(); });
  }
  function refreshLife() {
    return fetch("/api/lifecycle").then((r) => r.json()).then((data) => {
      LIFE = data;
      redraw();
      loadLearned();
    });
  }
  function readPhoto() {
    const input = document.getElementById("job-photo");
    const file = input && input.files && input.files[0];
    if (!file) return Promise.resolve("");
    if (file.size > 400000) return Promise.reject(new Error("That photo is too big."));
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("The photo did not load."));
      reader.readAsDataURL(file);
    });
  }
  function parentAct(act, topic, schoolId) {
    const fallback = state.mode === "school" ? state.mySchool : state.childSchool;
    const s = byId(schoolId || state.selected || fallback || LIFE.demoSchoolId);
    if (!s) return;
    if (act === "approve-draft") {
      const draft = parentDraft(s.id);
      if (draft) approveDraft(s.id, draft.slot);
      return;
    }
    const note = topic || "";
    const calls = {
      alert: ["/api/bots/alert", { schoolId: s.id, email: "", asthma: state.asthma, topic: note }, "alert"],
      ask: ["/api/bots/letter", { schoolId: s.id, kind: "records", topic: note }, "ask"],
      write: ["/api/bots/letter", { schoolId: s.id, kind: "records", topic: note }, "ask"],
      fix: ["/api/bots/repair", { schoolId: s.id, topic: note }, "fix"],
      records: ["/api/bots/letter", { schoolId: s.id, kind: "records", topic: note }, "records"],
      committee: ["/api/bots/escalate", { schoolId: s.id, topic: note }, "committee"]
    };
    const spec = calls[act] || calls.committee;
    api(spec[0], spec[1]).then((d) => {
      if (act === "alert") state.alerts.add(s.id);
      rememberDraft(s.id, spec[2], d, "");
      log("Draft ready. Approve it to log the send.");
      renderPanel();
    }).catch((err) => { state.banner = err.message; renderPanel(); });
  }
  function onPilot(t) {
    const act = t.dataset.act;
    const id = t.dataset.issue;
    state.banner = "";
    if (act === "edit-business") {
      state.editBusiness = true;
      renderPanel();
      return;
    }
    if (act === "save-business") {
      const profile = {
        name: (document.getElementById("biz-name") || {}).value || "",
        trades: (document.getElementById("biz-trades") || {}).value || "",
        area: (document.getElementById("biz-area") || {}).value || "",
        photo: builderProfile().photo || ""
      };
      try { localStorage.setItem("hs-builder-profile", JSON.stringify(profile)); } catch (e) { /* private mode */ }
      state.editBusiness = false;
      renderPanel();
      return;
    }
    if (act === "citywide") {
      state.selected = null;
      state.hidePanel = false;
      redraw();
      return;
    }
    if (act === "quote" && id) {
      const job = (LIFE.issues || []).find((item) => String(item.id) === String(id));
      api("/api/messages", {
        from_role: "builder",
        to_role: "admin",
        to_school_id: job ? job.schoolId : "BPS-107",
        subject: "Quote — " + (job ? job.title : "job"),
        body: "Drafted by Kindred AI Bot.\n\nQuote for " + (job ? job.title : "this job") + ".\n",
        request_id: "job-" + id
      }).then((message) => { state.quoteDraft = message; renderPanel(); }).catch((err) => { state.banner = err.message; renderPanel(); });
      return;
    }
    if (act === "quote-save" || act === "quote-send" || act === "quote-resend") {
      const draft = state.quoteDraft;
      if (!draft) return;
      if (act === "quote-resend") {
        api("/api/messages/" + draft.id + "/resend", {}).then((message) => { state.quoteDraft = message; renderPanel(); });
        return;
      }
      const subject = (document.getElementById("quote-subject") || {}).value || draft.subject;
      const body = (document.getElementById("quote-body") || {}).value || draft.body;
      const path = act === "quote-send" ? "/api/messages/" + draft.id + "/send" : "/api/messages/" + draft.id;
      api(path, { subject: subject, body: body }).then((message) => { state.quoteDraft = message; renderPanel(); refreshCare(); });
      return;
    }
    if (act === "care-approve" || act === "care-assign" || act === "care-reply" || act === "care-close" || act === "care-accept" || act === "care-reject") {
      const path = {
        "care-approve": "approve",
        "care-assign": "assign",
        "care-reply": "reply",
        "care-close": "close",
        "care-accept": "quote/accept",
        "care-reject": "quote/reject"
      }[act];
      api("/api/care/" + t.dataset.request + "/" + path, { role: "admin" }).then(() => refreshCare()).catch((err) => { state.banner = err.message; renderPanel(); refreshCare(); });
      return;
    }
    if (act === "care-quote" || act === "care-progress" || act === "care-done") {
      const id = t.dataset.request;
      const note = ((document.getElementById("quote-note-" + id) || {}).value) || "";
      const amount = ((document.getElementById("quote-amount-" + id) || {}).value) || "";
      const date = ((document.getElementById("quote-date-" + id) || {}).value) || "";
      if (act === "care-quote") {
        if (amount && !(Number(amount.replace(/[$,]/g, "")) > 0)) {
          state.banner = "Enter the quote as a number, like 1200.";
          renderPanel();
          return;
        }
        if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
          state.banner = "Use a date like 2026-12-20.";
          renderPanel();
          return;
        }
        try { sessionStorage.setItem("hs-quote-" + id, JSON.stringify({ amount: amount, date: date, note: note })); } catch (e) { /* private mode */ }
      }
      const path = act === "care-quote" ? "quote" : act === "care-progress" ? "progress" : "done";
      api("/api/care/" + id + "/" + path, { role: "builder", note: note, amount: amount, date: date }).then(() => refreshCare()).catch((err) => { state.banner = err.message; renderPanel(); refreshCare(); });
      return;
    }
    if (act === "flow-start") { startFlow(t); return; }
    if (act === "flow-edit") {
      const box = document.getElementById("flow-draft");
      if (box) box.focus();
      return;
    }
    if (act === "flow-save") {
      const flow = state.flow;
      if (!flow || !flow.message) return;
      const subject = (document.getElementById("flow-subject") || {}).value || flow.subject;
      const body = (document.getElementById("flow-draft") || {}).value || flow.draft;
      api("/api/messages/" + flow.message.id, { subject: subject, body: body }).then((message) => {
        flow.message = message;
        flow.subject = message.subject;
        flow.draft = message.body;
        state.banner = "Saved.";
        renderPanel();
      }).catch((err) => { state.banner = err.message; renderPanel(); });
      return;
    }
    if (act === "flow-resend") {
      const flow = state.flow;
      if (!flow || !flow.message) return;
      api("/api/messages/" + flow.message.id + "/resend", {}).then((message) => {
        flow.phase = "draft";
        flow.message = message;
        flow.subject = message.subject;
        flow.draft = message.body;
        renderPanel();
      }).catch((err) => { state.banner = err.message; renderPanel(); });
      return;
    }
    if (act === "reply-start") {
      const message = state.drawer && state.drawer.message;
      if (!message) return;
      api("/api/messages", {
        from_role: state.mode,
        to_role: message.from_role,
        to_school_id: message.to_school_id,
        subject: "Re: " + (message.subject || "request"),
        body: "Drafted by Kindred AI Bot.\n\n",
        request_id: message.request_id
      }).then((draft) => {
        state.drawer.reply = draft;
        renderDrawer();
      }).catch(() => {});
      return;
    }
    if (act === "reply-save" || act === "reply-send") {
      const reply = state.drawer && state.drawer.reply;
      if (!reply) return;
      const subject = (document.getElementById("reply-subject") || {}).value || reply.subject;
      const body = (document.getElementById("reply-body") || {}).value || reply.body;
      const path = act === "reply-send" ? "/api/messages/" + reply.id + "/send" : "/api/messages/" + reply.id;
      api(path, { subject: subject, body: body }).then((message) => {
        state.drawer.reply = null;
        state.drawer.message = message.status === "sent" ? message : state.drawer.message;
        if (message.status !== "sent") state.drawer.reply = message;
        renderDrawer();
        refreshCare();
      }).catch(() => {});
      return;
    }
    if (act === "flow-view") {
      const message = state.flow && state.flow.message;
      if (!message) return;
      state.drawer = { message: message, reply: null };
      renderDrawer();
      return;
    }
    if (act === "flow-send") { sendFlow(); return; }
    if (act === "save-child" || act === "save-school") {
      const schoolId = state.selected || (act === "save-child" ? state.childSchool : state.mySchool) || LIFE.demoSchoolId;
      if (!schoolId) return;
      if (act === "save-child") {
        state.childSchool = schoolId;
        try { localStorage.setItem("hs-child", schoolId); } catch (e) { /* private mode */ }
      } else {
        state.mySchool = schoolId;
        try { localStorage.setItem("hs-my-school", schoolId); } catch (e) { /* private mode */ }
      }
      state.selected = schoolId;
      redraw();
      return;
    }
    if (act === "router" || act === "router-edit" || act === "router-send" || act === "router-skip") {
      onRouter(t);
      return;
    }
    if (act === "alert" || act === "ask" || act === "write" || act === "fix" || act === "records" || act === "committee" || act === "approve-draft") {
      parentAct(act, t.dataset.topic || "", t.dataset.school || "");
      return;
    }
    if (act === "learn") {
      if (!t.dataset.learn) { state.banner = "Nothing is waiting."; renderPanel(); return; }
      api("/api/learn/" + t.dataset.learn + "/approve", {}).then((res) => {
        T = res.thresholds;
        legend();
        redraw();
        loadLearned();
        log("Rule approved. The map was scored again.");
      }).catch((err) => { state.banner = err.message; renderPanel(); });
      return;
    }
    if (!id) { state.banner = "Nothing is waiting."; renderPanel(); return; }
    if (act === "approve") {
      api("/api/lifecycle/" + id + "/approve", {}).then((issue) => {
        log(issue.statusLine);
        state.banner = "";
        return refreshLife();
      }).catch((err) => { state.banner = err.message; renderPanel(); });
      return;
    }
    const send = (photo) => api("/api/lifecycle/" + id + "/draft", { action: act, photo: photo || "" }).then((issue) => {
      log(issue.statusLine);
      state.banner = "";
      return refreshLife();
    }).catch((err) => { state.banner = err.message; renderPanel(); });
    if (act === "done") {
      readPhoto().then(send).catch((err) => { state.banner = err.message; renderPanel(); });
      return;
    }
    send("");
  }
  function rememberDraft(schoolId, slot, draft, email) {
    state.serverDrafts[schoolId] = state.serverDrafts[schoolId] || {};
    draft.kind = slot;
    if (email) draft.email = email;
    state.serverDrafts[schoolId][slot] = draft;
  }
  function approveDraft(schoolId, slot) {
    const draft = (state.serverDrafts[schoolId] || {})[slot];
    if (!draft) return;
    api("/api/drafts/" + draft.id + "/approve").then((res) => {
      draft.status = res.status;
      if (slot === "escalate") {
        state.added.add(schoolId);
        state.voices[schoolId] = (state.voices[schoolId] || 0) + 1;
        state.status[schoolId] = "submitted";
      }
      log("Approved and logged.");
      renderPanel();
    }).catch((err) => { log(err.message); renderPanel(); });
  }
  Promise.all([
    fetch("/api/schools").then((r) => r.ok ? r.json() : Promise.reject()).catch(() => fetch("schools.json").then((r) => r.json())),
    fetch("/api/thresholds").then((r) => r.ok ? r.json() : Promise.reject()).catch(() => fetch("thresholds.json").then((r) => r.json())),
    fetch("/api/lifecycle").then((r) => r.ok ? r.json() : { issues: [], demoSchoolId: "" }).catch(() => ({ issues: [], demoSchoolId: "" })),
    fetch("/api/repair-requests").then((r) => r.ok ? r.json() : { requests: [] }).catch(() => ({ requests: [] })),
    fetch("/api/care").then((r) => r.ok ? r.json() : { requests: [] }).catch(() => ({ requests: [] }))
  ]).then((pair) => {
    DATA = pair[0];
    T = pair[1];
    LIFE = pair[2] || LIFE;
    REPAIRS = (pair[3] && pair[3].requests) || [];
    CARE = (pair[4] && pair[4].requests) || [];
    const place = new URLSearchParams((location.hash || "").replace(/^#/, ""));
    const hashRole = place.get("role");
    const asked = new URLSearchParams(location.search).get("role") || hashRole;
    if (asked === "parent" || asked === "school" || asked === "builder" || asked === "admin") {
      state.mode = asked;
      hadSavedRole = true;
      try { localStorage.setItem("hs-role", asked); } catch (e) { /* private mode */ }
    }
    bootMap();
    const boot = document.getElementById("boot");
    if (boot) boot.hidden = true;
    const query = new URLSearchParams(location.search);
    const requestId = query.get("request") || place.get("request");
    const request = requestId ? (CARE || []).find((item) => String(item.id) === String(requestId)) : null;
    restoreFlow(request, query.get("step") || place.get("step"), query.get("card") || place.get("card"));
    const schoolId = (request && request.school_code) || query.get("school") || place.get("school");
    history.replaceState({
      school: schoolId,
      role: state.mode,
      request: requestId,
      step: state.flow ? state.flow.phase : (query.get("step") || place.get("step")),
      card: state.flow ? state.flow.card : (query.get("card") || place.get("card"))
    }, "", placeUrl());
    if (schoolId && byId(schoolId)) open(schoolId, false);
    loadLearned();
    refreshCare();
    setInterval(refreshCare, 4000);
    if (!hadSavedRole) openWho();
    else if ((state.mode === "parent" || state.mode === "school") && !(scopeIds() || []).length) openSchools();
    else fitScope();
    window.HSAPP = { open: open, state: state, tierOf: tierOf, schools: schools };
  }).catch(() => {
    const boot = document.getElementById("boot");
    if (boot) boot.hidden = true;
    document.getElementById("count").textContent = "The school file did not load.";
  });
})();
