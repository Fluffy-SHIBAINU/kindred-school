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
    hidePanel: false,
    banner: ""
  };
  try { state.asthma = localStorage.getItem("hs-asthma") === "1"; } catch (e) { /* private mode */ }
  try {
    const role = localStorage.getItem("hs-role");
    if (role === "parent" || role === "school" || role === "admin" || role === "builder") state.mode = role;
    state.childSchool = localStorage.getItem("hs-child") || "";
    state.mySchool = localStorage.getItem("hs-my-school") || "";
  } catch (e) { /* private mode */ }

  let DATA = null;
  let T = null;
  let LIFE = { demoSchoolId: "", builderName: "Rivera HVAC", issues: [] };
  let LEARN = [];
  let map, cluster;

  function esc(v) {
    return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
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
  function tierOf(s) {
    const rooms = (s.heat && s.heat.hotRooms) || [];
    const temps = rooms.map((r) => r[1]);
    const hot = temps.filter((t) => t >= T.heat.watchF).length;
    const heatSevere = temps.filter((t) => t >= T.heat.severeRoomF).length >= T.heat.severeRoomCount || temps.some((t) => t >= T.heat.severeAnyF);
    const heatWatch = !heatSevere && hot >= 1;
    const air = s.air || {};
    const co2 = air.co2High || 0;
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
    const cur = state.feedback[key] || "";
    return '<div class="fb" role="group" aria-label="Feedback">' +
      ["Correct", "Wrong", "Needs edit", "Missing evidence"].map((label) =>
        '<button type="button" data-fb="' + esc(key) + '" data-v="' + esc(label) + '" aria-pressed="' + (cur === label) + '">' + label + "</button>"
      ).join("") + "</div>" +
      (cur ? '<p class="note">Marked ' + esc(cur) + ". Saved.</p>" : "");
  }

  function drawMarkers() {
    const list = schools().filter(visible);
    const counts = { green: 0, yellow: 0, severe: 0 };
    const placed = [];
    list.forEach((s) => {
      if (typeof s.lat !== "number") return;
      const t = tierOf(s);
      counts[t.tier] += 1;
      placed.push({ id: s.id, lat: s.lat, lon: s.lon, tier: t.tier, kinds: t.severeKinds });
    });
    MapStyle.setSchools(placed, state.mode, open);
    document.getElementById("count").textContent = list.length + " schools · " + counts.green + " green · " + counts.yellow + " watch · " + counts.severe + " severe";
  }

  function legend() {
    document.getElementById("legend").innerHTML =
      '<h2>Three tiers</h2><ul>' +
      '<li><span class="dot ok" style="display:inline-block;vertical-align:middle"></span> Green. Nothing in watch or severe.</li>' +
      '<li><span class="dot watch" style="display:inline-block;vertical-align:middle"></span> Yellow, still. A room at or above ' + T.heat.watchF + '°F, CO2 ' + T.air.co2Watch + '–' + (T.air.co2Severe - 1) + ' ppm, PM2.5 ' + T.air.pm25Watch + '–' + T.air.pm25Severe + ', asthma above the ' + T.stateAsthmaAverage + '% state average, a fountain that failed or a test older than ' + T.water.staleDays + ' days, or a data question.</li>' +
      '<li>Moving icon, the serious cases only. ' + T.heat.severeRoomCount + ' rooms at or above ' + T.heat.severeRoomF + '°F, or any room at or above ' + T.heat.severeAnyF + '°F. CO2 at or above ' + T.air.co2Severe + ' ppm. PM2.5 at or above ' + T.air.pm25Severe + ' (EPA unhealthy). Lead at or above ' + T.water.leadActionPpb + ' µg/L. Asthma at or above the ' + T.asthma.severePercentile + 'th percentile and an air or heat problem together.</li>' +
      '<li>A ? stays in the school panel. A bad sensor never gets a moving icon.</li>' +
      '</ul>';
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
        (s.heat.hotRooms && s.heat.hotRooms.length ? "<p>" + s.heat.hotRooms.map((r) => esc(roomLabel(r[0])) + " " + r[1] + "°F").join(" · ") + "</p>" : "") +
        '<p class="note">78°F is TerraBase’s line for High. Council list: 2025 docket 0149.</p>' +
        fb(s.id + ":heat") + "</div>");
    }
    if (s.asthma) {
      blocks.push('<div class="block"><h3>Asthma ' + (tone.asthmaSevere ? badge("warn", "Severe") : tone.asthmaWatch ? badge("watch", "Watch") : badge("", "Clear")) + " " + badge("", "Real") + "</h3>" +
        '<p class="num">' + esc(s.asthma.prev) + "%</p>" +
        "<p>" + esc(s.asthma.pctile) + "th percentile in Massachusetts. State average 10.5%. Nurse-file enrollment about " + esc(s.asthma.enr) + ".</p>" +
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
    if (s.simulated && Object.keys(s.simulated).length) {
      const bits = Object.entries(s.simulated).map(([k, v]) => k.split(" / ")[0] + " " + v).join(". ");
      blocks.push('<div class="block"><h3>Simulated file ' + badge("sim", "Simulated") + "</h3><p>" + esc(bits) + ". Not a real work-order system.</p></div>");
    }
    return blocks.join("");
  }

  function draftBox(draft, approveId) {
    if (!draft) return "";
    const sent = draft.status === "sent";
    return '<div class="phone" id="phone"><p class="from">Draft · ' + esc(draft.via || "template") + "</p><p>" + esc(draft.body) + "</p>" +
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
      '<p class="note">A bot drafts these from the school evidence. Nothing is marked sent until you approve.</p>' +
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
      '<p class="note">The bot writes the request. A person approves it before it goes to facilities.</p>' +
      '<div class="actions">' +
      (step ? "" : '<button type="button" class="dark" id="act-draft">Send repair request to facilities</button>') +
      (step === "drafted" ? '<button type="button" class="dark" id="act-approve">Approve draft</button>' : "") +
      (step === "approved" ? '<button type="button" class="light" id="act-submit">Submit to facilities</button>' : "") +
      (step === "submitted" ? '<button type="button" class="light" id="act-close">Mark closed</button>' : "") +
      '<button type="button" class="light" id="act-fixed">Mark fixed</button>' +
      "</div>" +
      (step ? '<p class="status">Repair request: ' + esc(step) + ".</p>" : '<p class="status">No repair request yet.</p>') +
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
    const live = ["assigned", "quote_draft", "quote_ok", "done_draft", "done", "recheck_draft", "recheck", "resolve_draft", "resolved", "notice_draft"];
    return (LIFE.issues || []).filter((item) => item.builder && live.indexOf(item.status) >= 0);
  }
  function pilotButtons(buttons) {
    return '<div class="pilot-actions">' + buttons.map((b) =>
      '<button type="button" class="' + (b.suggest ? "dark" : "light") + '" data-act="' + esc(b.act) + '"' +
      (b.issue ? ' data-issue="' + esc(b.issue) + '"' : "") +
      (b.learn ? ' data-learn="' + esc(b.learn) + '"' : "") +
      ">" + esc(b.label) + "</button>"
    ).join("") + "</div>";
  }
  function evidenceBlock(s) {
    if (!s) return "";
    return '<details class="evidence"><summary>See the evidence</summary>' + indicatorBlocks(s) + "</details>";
  }
  function photoHtml(issue) {
    if (!issue || !issue.photo || String(issue.photo).indexOf("data:image/") !== 0) return "";
    return '<img class="job-photo" alt="Photo of the finished work" src="' + esc(issue.photo) + '">';
  }
  function panelShell(micro, title, status, why, body) {
    return '<button type="button" class="close" id="panel-close">Close</button>' +
      '<p class="micro">' + esc(micro) + "</p><h2>" + esc(title) + "</h2>" +
      '<p class="status-line">' + esc(status) + "</p>" +
      (why ? "<p>" + esc(why) + "</p>" : "") +
      (state.banner ? '<p class="note">' + esc(state.banner) + "</p>" : "") +
      (body || "");
  }
  function approveCard(issue) {
    return '<p class="draft">' + esc(issue.draft) + "</p>" + photoHtml(issue) +
      pilotButtons([{ act: "approve", issue: issue.id, label: "Approve", suggest: true }]);
  }
  function parentDraft(id) {
    const pack = state.serverDrafts[id] || {};
    if (pack.alert && pack.alert.status !== "sent") return Object.assign({ slot: "alert" }, pack.alert);
    if (pack.escalate && pack.escalate.status !== "sent") return Object.assign({ slot: "escalate" }, pack.escalate);
    return null;
  }
  function parentSuggestion(s) {
    const tone = tierOf(s);
    if (tone.tier !== "severe" && (tone.asthmaWatch || tone.asthmaSevere)) return "write";
    if (tone.tier === "yellow" && tone.waterWatch) return "write";
    return "alert";
  }
  function parentPanel() {
    const s = byId(state.selected || state.childSchool || LIFE.demoSchoolId);
    if (!s) return "";
    const sensor = plainStatus(s);
    const issue = issuesFor(s.id)[0];
    const draft = parentDraft(s.id);
    const saved = state.childSchool === s.id
      ? '<p class="note">This is your child\'s school.</p>'
      : '<p><button type="button" class="textish" data-act="save-child">Save as my child\'s school</button></p>';
    const repair = issue ? '<p class="note">' + esc(issue.statusLine) + "</p>" : "";
    const actions = draft
      ? '<p class="draft">' + esc(draft.body) + "</p>" + pilotButtons([{ act: "approve-draft", label: "Approve", suggest: true }])
      : pilotButtons([
        { act: "alert", label: "Alert me", suggest: parentSuggestion(s) === "alert" },
        { act: "write", label: "Write to the school", suggest: parentSuggestion(s) === "write" },
        { act: "committee", label: "Take it to the School Committee", suggest: parentSuggestion(s) === "committee" }
      ]);
    return panelShell("Parent", s.name, sensor.label, sensor.why, saved + repair + actions + evidenceBlock(s));
  }
  function schoolButtons(issue) {
    if (issue.suggested === "approve" && (issue.draftAction === "repair" || issue.draftAction === "fixed" || issue.draftAction === "tell")) {
      return approveCard(issue);
    }
    return pilotButtons([
      { act: "repair", issue: issue.id, label: "Send repair request", suggest: issue.suggested === "repair" },
      { act: "tell", issue: issue.id, label: "Tell parents", suggest: issue.suggested === "tell" },
      { act: "fixed", issue: issue.id, label: "Mark fixed", suggest: issue.suggested === "fixed" }
    ]);
  }
  function schoolPanel() {
    const s = byId(state.selected || state.mySchool || LIFE.demoSchoolId);
    if (!s) return "";
    const rows = issuesFor(s.id);
    const issue = rows[0];
    const sensor = plainStatus(s);
    const save = state.mySchool === s.id
      ? ""
      : '<p><button type="button" class="textish" data-act="save-school">Use this as my school</button></p>';
    const list = rows.length > 1
      ? '<ol class="plain-list">' + rows.map((item) => "<li>" + esc(item.title) + "</li>").join("") + "</ol>"
      : "";
    return panelShell(
      "School Admin",
      s.name,
      issue && issue.suggested === "approve" ? "Ready for you" : (issue ? issue.statusLine : sensor.label),
      issue ? issue.title : sensor.why,
      save + list + (issue ? schoolButtons(issue) : "<p>No open repair at this school.</p>") + evidenceBlock(s)
    );
  }
  function adminButtons(issue) {
    const waiting = (LEARN || []).find((p) => p.status === "pending");
    if (issue && issue.suggested === "approve" && (issue.draftAction === "budget" || issue.draftAction === "assign")) {
      return approveCard(issue);
    }
    const suggest = issue ? issue.suggested : "";
    return pilotButtons([
      { act: "budget", issue: issue && issue.id, label: "Approve priority and budget", suggest: suggest === "budget" },
      { act: "assign", issue: issue && issue.id, label: "Assign a builder", suggest: suggest === "assign" },
      { act: "learn", learn: waiting && waiting.id, label: "Approve what the bots learned", suggest: suggest !== "budget" && suggest !== "assign" && !!waiting }
    ]);
  }
  function adminPanel() {
    const top = (DATA.boston || []).slice().sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, 10);
    const requests = openRequests();
    const focus = requests[0];
    const list = top.map((s) => '<button type="button" class="rank-btn" data-open="' + esc(s.id) + '">' + esc(s.name) +
      "<small>" + esc(plainStatus(s).label) + "</small></button>").join("");
    const reqs = requests.length
      ? requests.slice(0, 5).map((item) => "<p><strong>" + esc(item.schoolName) + "</strong><br>" + esc(item.statusLine) + "</p>").join("")
      : "<p>No open request yet.</p>";
    return panelShell(
      "Admin",
      "Citywide",
      requests.length ? "Open requests are waiting" : "Nothing is waiting on you",
      focus ? focus.schoolName + ". " + focus.statusLine : "The schools below are the ones to look at first.",
      adminButtons(focus) +
      '<div class="block"><h3>Top 10 riskiest schools</h3>' + list + "</div>" +
      '<div class="block"><h3>Oldest open requests</h3>' + reqs + "</div>" +
      evidenceBlock(focus && byId(focus.schoolId))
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
  function builderPanel() {
    const job = builderJobs()[0];
    if (!job) {
      return panelShell("Builder", LIFE.builderName || "Builder", "No job yet", "When the district assigns a repair, it shows up here.", "");
    }
    return panelShell(
      "Builder · " + (job.builder || LIFE.builderName || ""),
      job.schoolName,
      job.suggested === "approve" ? "Ready for you" : job.title,
      job.address ? "Where: " + job.address : job.statusLine,
      "<p>What: " + esc(job.title) + "</p><p>Why: " + esc(job.detail) + "</p>" +
      builderButtons(job) + photoHtml(job) + evidenceBlock(byId(job.schoolId))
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
  }
  function renderRank() {
    const el = document.getElementById("rank");
    if (el) el.hidden = true;
  }

  function paintChrome() {
    document.getElementById("region-boston").setAttribute("aria-pressed", String(state.region === "boston"));
    document.getElementById("region-ma").setAttribute("aria-pressed", String(state.region === "ma"));
    ["parent", "school", "admin", "builder"].forEach((mode) => {
      const btn = document.getElementById("mode-" + mode);
      if (btn) btn.setAttribute("aria-pressed", String(state.mode === mode));
    });
    document.querySelectorAll("[data-filter]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(state.filters.has(btn.dataset.filter)));
    });
  }

  function redraw() {
    paintChrome();
    drawMarkers();
    renderPanel();
    renderRank();
  }

  function open(id) {
    const s = byId(id);
    if (!s) return;
    const box = document.getElementById("hits");
    if (box) box.remove();
    state.hidePanel = false;
    state.selected = id;
    MapStyle.flyTo(s.lat, s.lon);
    renderPanel();
    renderRank();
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
          ? '<div class="actions"><button type="button" class="dark" data-learn="' + p.id + '">Approve</button><button type="button" class="light" data-reject="' + p.id + '">Reject</button></div>'
          : '<p class="note">' + esc(p.status) + "</p>")
      ).join("");
    }).catch(() => { el.textContent = "The learning log is not reachable."; });
  }
  function bootMap() {
    map = MapStyle.mount("map");
    legend();
    redraw();
  }

  document.body.addEventListener("click", (event) => {
    const t = event.target.closest("button");
    if (!t) return;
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
        document.getElementById("letter-note").textContent = "Drafted with " + d.via + ". Approve to write the audit log. Nothing is emailed.";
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
  q.addEventListener("input", () => {
    state.query = q.value.trim().toLowerCase();
    let box = document.getElementById("hits");
    if (!state.query) { if (box) box.remove(); return; }
    const hits = schools().filter((s) => (s.name || "").toLowerCase().includes(state.query)).slice(0, 8);
    if (!box) {
      box = document.createElement("div");
      box.id = "hits";
      box.className = "hits";
      q.parentElement.appendChild(box);
    }
    box.innerHTML = hits.map((s) => '<button type="button" data-open="' + esc(s.id) + '">' + esc(s.name) + "<br><small>" + esc(s.district || s.neighborhood || "") + "</small></button>").join("") || '<p class="note">No school with that name.</p>';
  });

  function api(path, body) {
    return fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {})
    }).then((res) => res.ok ? res.json() : res.text().then((t) => {
      let msg = t || "The server did not answer.";
      try {
        const parsed = JSON.parse(t);
        if (typeof parsed.detail === "string") msg = parsed.detail;
      } catch (e) { /* keep the raw text */ }
      return Promise.reject(new Error(msg));
    }));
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
  function parentAct(act) {
    const s = byId(state.selected || state.childSchool || LIFE.demoSchoolId);
    if (!s) return;
    if (act === "approve-draft") {
      const draft = parentDraft(s.id);
      if (draft) approveDraft(s.id, draft.slot);
      return;
    }
    if (act === "alert") {
      api("/api/bots/alert", { schoolId: s.id, email: "", asthma: state.asthma }).then((d) => {
        state.alerts.add(s.id);
        rememberDraft(s.id, "alert", d, "");
        log("Alert drafted. Approve it to log the send.");
        renderPanel();
      }).catch((err) => { state.banner = err.message; renderPanel(); });
      return;
    }
    if (act === "write") {
      const tone = tierOf(s);
      state.letterKind = (state.asthma || tone.asthmaSevere || tone.asthmaWatch) ? "plan504" : "records";
      api("/api/bots/letter", { schoolId: s.id, kind: state.letterKind }).then((d) => {
        state.letterDraft = d;
        document.getElementById("letter-title").textContent = state.letterKind === "plan504" ? "504 letter" : "Records letter";
        document.getElementById("letter-body").innerText = d.body;
        document.getElementById("letter-note").textContent = "Draft only. Approve to write the audit log. Nothing is emailed.";
        document.getElementById("letter").showModal();
      }).catch((err) => { state.banner = err.message; renderPanel(); });
      return;
    }
    api("/api/bots/escalate", { schoolId: s.id }).then((d) => {
      rememberDraft(s.id, "escalate", d);
      log("Escalation drafted. Approve to log it.");
      renderPanel();
    }).catch((err) => { state.banner = err.message; renderPanel(); });
  }
  function onPilot(t) {
    const act = t.dataset.act;
    const id = t.dataset.issue;
    state.banner = "";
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
    if (act === "alert" || act === "write" || act === "committee" || act === "approve-draft") {
      parentAct(act);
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
    fetch("/api/lifecycle").then((r) => r.ok ? r.json() : { issues: [], demoSchoolId: "" }).catch(() => ({ issues: [], demoSchoolId: "" }))
  ]).then((pair) => {
    DATA = pair[0];
    T = pair[1];
    LIFE = pair[2] || LIFE;
    if (!state.childSchool && LIFE.demoSchoolId) {
      state.childSchool = LIFE.demoSchoolId;
      try { localStorage.setItem("hs-child", state.childSchool); } catch (e) { /* private mode */ }
    }
    if (!state.mySchool && LIFE.demoSchoolId) {
      state.mySchool = LIFE.demoSchoolId;
      try { localStorage.setItem("hs-my-school", state.mySchool); } catch (e) { /* private mode */ }
    }
    bootMap();
    loadLearned();
    window.HSAPP = { open: open, state: state, tierOf: tierOf, schools: schools };
  }).catch(() => {
    document.getElementById("count").textContent = "The school file did not load.";
  });
})();
