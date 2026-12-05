(function () {
  const state = {
    region: "boston",
    mode: "parent",
    filters: new Set(),
    query: "",
    selected: null,
    asthma: false,
    alerts: new Set(),
    voices: { "BPS-107": 8, "BPS-124": 7, "BPS-055": 6, "BPS-123": 6, "BPS-037": 5 },
    added: new Set(),
    status: {},
    work: {},
    signed: null,
    feedback: {},
    audit: [],
    letterKind: null
  };
  try { state.asthma = localStorage.getItem("hs-asthma") === "1"; } catch (e) { /* private mode */ }

  const ICONS = {
    air: '<svg viewBox="0 0 24 18" fill="none" stroke="#111" stroke-width="1.4"><path d="M3 12c2-3 4-3 6 0s4 3 6 0 4-3 6 0"/><path d="M4 7c1.5-2 3-2 4.5 0s3 2 4.5 0 3-2 4.5 0"/></svg>',
    heat: '<svg viewBox="0 0 24 18" fill="none" stroke="#8a4038" stroke-width="1.4"><path d="M5 14c1.5-3 1.5-3 3 0s1.5 3 3 0 1.5-3 3 0 1.5 3 3 0"/><path d="M6 9c1.2-2.4 1.2-2.4 2.4 0s1.2 2.4 2.4 0 1.2-2.4 2.4 0 1.2 2.4 2.4 0"/></svg>',
    asthma: '<svg viewBox="0 0 24 18" fill="none" stroke="#111" stroke-width="1.3"><path d="M12 14c-2-3-5-3-7-1 2-4 5-6 7-8 2 2 5 4 7 8-2-2-5-2-7 1z"/></svg>',
    water: '<svg viewBox="0 0 24 18" fill="none" stroke="#111" stroke-width="1.3"><path d="M12 3c2 3 4 5 4 8a4 4 0 1 1-8 0c0-3 2-5 4-8z"/><circle class="ripple" cx="12" cy="14" r="6"/></svg>',
    data: "?"
  };

  let DATA = null;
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
  function issuesOf(s) { return s.issues || []; }
  function visible(s) {
    if (!state.filters.size) return true;
    return issuesOf(s).some((i) => state.filters.has(i));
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
    else if (s.heat && (s.heat.council || s.heat.limited)) bits.push("This building does not have full cooling.");
    if (s.air && s.air.co2Over) bits.push(roomLabel(s.air.co2Room) + " reached " + Math.round(s.air.co2High) + " ppm CO2. The air is stuffy.");
    if (s.air && s.air.fault) bits.push("A CO2 sensor in " + roomLabel(s.air.fault.room) + " reported a number that cannot be real.");
    if (issuesOf(s).includes("water")) bits.push("A fountain failed its test, or this school has no water table on file.");
    if (s.asthma && s.asthma.pctile >= 75) bits.push(s.asthma.prev + "% of students in the nurse file have asthma, higher than most Massachusetts schools.");
    if (state.asthma) bits.push("Pack the inhaler and give the school nurse a heads-up.");
    else if (classroom) bits.push("Give the school nurse a heads-up.");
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
      (cur ? '<p class="note">Marked ' + esc(cur) + ". Saved on this device.</p>" : "");
  }

  function drawMarkers() {
    cluster.clearLayers();
    const list = schools().filter(visible);
    list.forEach((s) => {
      if (typeof s.lat !== "number") return;
      let marker;
      const issues = issuesOf(s);
      if (state.mode === "school" || !issues.length) {
        const score = s.score || 0;
        const color = state.mode === "school"
          ? (score >= 70 ? "#8a4038" : score >= 40 ? "#8a5a32" : "#1f7a4d")
          : "#1f7a4d";
        const radius = state.mode === "school" ? 5 + Math.min(score, 100) / 14 : 6;
        marker = L.circleMarker([s.lat, s.lon], {
          radius: radius,
          color: color,
          weight: 1,
          fillColor: color,
          fillOpacity: 0.9
        });
      } else {
        const html = '<div class="stack">' + issues.map((k) => '<span class="ico ico-' + k + '">' + ICONS[k] + "</span>").join("") + '</div><div class="dot bad"></div>';
        const h = 16 + issues.length * 32;
        marker = L.marker([s.lat, s.lon], {
          icon: L.divIcon({ className: "pin", html: html, iconSize: [36, h], iconAnchor: [18, h] }),
          zIndexOffset: 400
        });
      }
      marker.on("click", () => open(s.id));
      marker.options.bad = issuesOf(s).length > 0;
      cluster.addLayer(marker);
    });
    const clear = list.filter((s) => !issuesOf(s).length).length;
    document.getElementById("count").textContent = list.length + " schools · " + clear + " clear";
  }

  function legend() {
    document.getElementById("legend").innerHTML =
      '<h2>How to read a dot</h2><ul>' +
      '<li><span class="dot ok" style="display:inline-block;vertical-align:middle"></span> Clear. Nothing is over the line.</li>' +
      "<li>Air swirls when CO2 is at least 1,000 ppm or PM2.5 is at least 17.5.</li>" +
      "<li>Heat waves when a room is at least 78°F, or the building has no full cooling.</li>" +
      "<li>Lungs pulse when student asthma is at or above the 75th percentile. State average is 10.5%.</li>" +
      "<li>A drop means a fountain failed the test, or there is no water table on file.</li>" +
      "<li>A blinking ? is a bad sensor, a dead sensor, or two files that disagree.</li>" +
      "</ul>";
  }

  function indicatorBlocks(s) {
    const blocks = [];
    if (s.air) {
      const bad = issuesOf(s).includes("air");
      blocks.push('<div class="block"><h3>Air ' + badge(bad ? "warn" : "", bad ? "Over the line" : "Typical") + " " + badge("", "Real") + "</h3>" +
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
      const bad = issuesOf(s).includes("heat");
      const why = s.heat.hot
        ? s.heat.hot + " rooms were at or above 78°F, up to " + s.heat.tempHigh + "°F in " + roomLabel(s.heat.tempRoom) + "."
        : (s.heat.council ? "On the City Council list of schools without enough cooling." : "Windows or a small unit are the cooling. TerraBase HVAC: " + (s.heat.hvac || "not listed") + ".");
      blocks.push('<div class="block"><h3>Heat ' + badge(bad ? "warn" : "", bad ? "Needs a look" : "Ok today") + " " + badge("", "Real") + "</h3>" +
        "<p>" + esc(why) + "</p>" +
        (s.heat.hotRooms && s.heat.hotRooms.length ? "<p>" + s.heat.hotRooms.map((r) => esc(roomLabel(r[0])) + " " + r[1] + "°F").join(" · ") + "</p>" : "") +
        '<p class="note">78°F is TerraBase’s line for High. Council list: 2025 docket 0149.</p>' +
        fb(s.id + ":heat") + "</div>");
    }
    if (s.asthma) {
      const bad = s.asthma.pctile >= 75;
      blocks.push('<div class="block"><h3>Asthma ' + badge(bad ? "warn" : "", bad ? "Above most schools" : "Near the state") + " " + badge("", "Real") + "</h3>" +
        '<p class="num">' + esc(s.asthma.prev) + "%</p>" +
        "<p>" + esc(s.asthma.pctile) + "th percentile in Massachusetts. State average 10.5%. Nurse-file enrollment about " + esc(s.asthma.enr) + ".</p>" +
        '<p class="note">MA DPH school-nurse file, in the MassDEP workbook updated Dec 5, 2025.</p>' +
        fb(s.id + ":asthma") + "</div>");
    } else {
      blocks.push('<div class="block"><h3>Asthma</h3><p>No row in the K–8 nurse file for this school. No percent is invented.</p></div>');
    }
    if (s.water) {
      const bad = s.water.state === "issue" || s.water.state === "gap";
      blocks.push('<div class="block"><h3>Water ' + badge(bad ? "warn" : "", bad ? "Check it" : "On file") + " " + badge("", "Real") + "</h3>" +
        "<p>" + esc(s.water.text) + "</p>" +
        (s.water.date ? '<p class="note">Sampled ' + esc(s.water.date) + ". Action level 15 µg/L lead.</p>" : "") +
        fb(s.id + ":water") + "</div>");
    }
    if (s.dataNotes && s.dataNotes.length) {
      blocks.push('<div class="block"><h3>Data check ' + badge("warn", "Needs a person") + "</h3>" +
        s.dataNotes.map((n) => "<p>" + esc(n) + "</p>").join("") + fb(s.id + ":data") + "</div>");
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

  function parentActions(s) {
    const on = state.alerts.has(s.id);
    const count = voiceCount(s.id);
    const st = listStatus(s.id);
    const countLine = count >= 5
      ? count + " families have asked the committee to look. Status: " + (st || "on committee list") + "."
      : count > 0
        ? "Under 5 families. The public list hides a count that small. Status: submitted."
        : "No family has added a voice yet.";
    return '<div class="block"><h3>What you can do</h3>' +
      '<p class="note">A bot can draft these. Nothing goes out until you click.</p>' +
      '<label class="check"><input type="checkbox" id="asthma-toggle" ' + (state.asthma ? "checked" : "") + '><span>My child has asthma. Saved only on this device.</span></label>' +
      '<div class="actions">' +
      '<button type="button" class="' + (on ? "dark" : "light") + '" id="act-alert">' + (on ? "Alert is on" : "Alert me") + "</button>" +
      '<button type="button" class="light" id="act-records">Write a records letter</button>' +
      '<button type="button" class="light" id="act-504">Write a 504 letter</button>' +
      '<button type="button" class="light" id="act-voice">' + (state.added.has(s.id) ? "Your voice is in" : "Escalate to School Committee") + "</button>" +
      "</div>" +
      (on ? '<div class="phone" id="phone"><p class="from">Healthy Schools · now</p><p>' + esc(alertCopy(s)) + '</p><p class="note">Email and text are not hooked up. This is the preview.</p>' + fb(s.id + ":alert") + "</div>" : "") +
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

  function renderPanel() {
    const el = document.getElementById("panel");
    const s = state.selected && byId(state.selected);
    if (!s) { el.hidden = true; return; }
    el.hidden = false;
    const sentence = issuesOf(s).length ? alertCopy(s) : "This school is clear on the lines we can see.";
    el.innerHTML =
      '<button type="button" class="close" id="panel-close">Close</button>' +
      '<p class="micro">' + esc(s.id || s.code || "") + " · " + esc(s.neighborhood || s.district || "") + "</p>" +
      "<h2>" + esc(s.name) + "</h2>" +
      '<p class="where">' + esc(s.address || s.district || "") + "</p>" +
      '<p class="lead">' + esc(sentence) + "</p>" +
      (state.mode === "parent" ? parentActions(s) : schoolActions(s)) +
      indicatorBlocks(s) +
      auditBlock();
  }

  function renderRank() {
    const el = document.getElementById("rank");
    if (state.mode !== "school" || state.region !== "boston") { el.hidden = true; return; }
    el.hidden = false;
    const rows = DATA.boston.slice().sort((a, b) => b.score - a.score).slice(0, 12);
    el.innerHTML = '<p class="micro">Committee</p><h2 style="font-size:22px">Priority</h2>' +
      rows.map((s) => '<button type="button" class="rank-btn" data-open="' + esc(s.id) + '">' + esc(s.name) +
        "<small>Score " + s.score + " · " + (issuesOf(s).join(", ") || "clear") + "</small></button>").join("") +
      '<div class="block"><h3>Sign-off</h3>' +
      (state.signed
        ? "<p>Signed by " + esc(state.signed.name) + ", " + esc(state.signed.role) + ".</p>"
        : '<form id="sign-form"><input id="sign-name" placeholder="Your name" required style="width:100%;margin:6px 0"><select id="sign-role"><option>Facilities staff</option><option>Committee staff</option></select><div class="actions"><button class="dark" type="submit">Sign the list</button><button type="button" class="light" id="print">Export</button></div></form>') +
      "</div>";
  }

  function paintChrome() {
    document.getElementById("region-boston").setAttribute("aria-pressed", String(state.region === "boston"));
    document.getElementById("region-ma").setAttribute("aria-pressed", String(state.region === "ma"));
    document.getElementById("mode-parent").setAttribute("aria-pressed", String(state.mode === "parent"));
    document.getElementById("mode-school").setAttribute("aria-pressed", String(state.mode === "school"));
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
    state.selected = id;
    map.flyTo([s.lat, s.lon], Math.max(map.getZoom(), 15), { duration: 0.6 });
    renderPanel();
    renderRank();
  }

  function bootMap() {
    map = L.map("map", { zoomControl: true, scrollWheelZoom: true });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap",
      maxZoom: 19
    }).addTo(map);
    cluster = L.markerClusterGroup({
      disableClusteringAtZoom: 14,
      maxClusterRadius: 42,
      spiderfyOnMaxZoom: true,
      showCoverageOnHover: false,
      iconCreateFunction: function (c) {
        const kids = c.getAllChildMarkers();
        const bad = kids.some((m) => m.options.bad);
        return L.divIcon({
          className: "",
          html: '<div class="cluster ' + (bad ? "bad" : "") + '">' + c.getChildCount() + "</div>",
          iconSize: [36, 36]
        });
      }
    });
    map.addLayer(cluster);
    map.setView([42.315, -71.07], 12);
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
      const box = state.region === "boston" ? [[42.23, -71.19], [42.41, -70.99]] : [[41.4, -73.5], [42.9, -69.9]];
      map.fitBounds(box, { padding: [20, 20] });
    } else if (t.dataset.mode) {
      state.mode = t.dataset.mode;
      redraw();
    } else if (t.dataset.filter) {
      if (state.filters.has(t.dataset.filter)) state.filters.delete(t.dataset.filter);
      else state.filters.add(t.dataset.filter);
      redraw();
    } else if (t.dataset.open) open(t.dataset.open);
    else if (t.dataset.fb) {
      state.feedback[t.dataset.fb] = t.dataset.v;
      log("Feedback " + t.dataset.v + " on " + t.dataset.fb + ".");
      renderPanel();
    } else if (t.id === "panel-close") {
      state.selected = null;
      renderPanel();
    } else if (t.id === "act-alert") {
      const id = state.selected;
      if (state.alerts.has(id)) state.alerts.delete(id);
      else { state.alerts.add(id); log("Alert turned on for " + byId(id).name + ". Kept on this device."); }
      renderPanel();
    } else if (t.id === "act-records" || t.id === "act-504") {
      state.letterKind = t.id === "act-504" ? "504" : "records";
      const s = byId(state.selected);
      document.getElementById("letter-title").textContent = state.letterKind === "504" ? "504 letter" : "Records letter";
      document.getElementById("letter-body").innerText = state.letterKind === "504" ? planLetter(s) : recordsLetter(s);
      document.getElementById("letter-note").textContent = "Review it. Send only if it still sounds like you.";
      document.getElementById("letter").showModal();
    } else if (t.id === "act-voice") {
      const id = state.selected;
      if (!state.added.has(id)) {
        state.added.add(id);
        state.voices[id] = (state.voices[id] || 0) + 1;
        state.status[id] = "submitted";
        log("Anonymous voice added for " + byId(id).name + ". No name stored.");
      }
      renderPanel();
    } else if (t.id === "act-draft") {
      const s = byId(state.selected);
      state.work[s.id] = { step: "drafted", text: workText(s) };
      log("Repair request drafted for " + s.name + ". Not submitted.");
      renderPanel();
    } else if (t.id === "act-approve") {
      state.work[state.selected].step = "approved";
      log("Staff approved the repair draft for " + byId(state.selected).name + ".");
      renderPanel();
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
    const s = byId(state.selected);
    log((state.letterKind === "504" ? "504 letter" : "Records letter") + " sent by the parent for " + (s ? s.name : "a school") + ". Delivery is not hooked up in this draft.");
    document.getElementById("letter-note").textContent = "Sent from this draft. No email left this browser.";
    renderPanel();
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

  fetch("schools.json").then((r) => r.json()).then((data) => {
    DATA = data;
    bootMap();
    window.HSAPP = { open: open, state: state };
  }).catch(() => {
    document.getElementById("count").textContent = "The school file did not load.";
  });
})();
