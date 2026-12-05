(function () {
  const HS = window.HS;
  const state = {
    view: "parent",
    region: "boston",
    bostonId: "BPS-107",
    maId: "keith",
    query: "",
    asthma: false,
    letter: null,
    reportSaved: "",
    expanded: "BPS-107",
    maExpanded: "keith",
    signed: null,
    rule: "proposed",
    verdict: "",
    comment: "",
    role: "Facilities staff",
    corrected: "1319",
    extraFeedback: []
  };

  try {
    state.asthma = localStorage.getItem("hs-asthma-family") === "1";
  } catch (err) {
    state.asthma = false;
  }

  const viewEl = document.getElementById("view");
  const dialog = document.getElementById("letter-dialog");

  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[ch]));
  }

  function badge(kind, label) {
    return `<span class="badge ${kind}">${esc(label)}</span>`;
  }

  function pct(n) {
    return `${Math.round(n * 1000) / 10}%`;
  }

  function ofState(prev) {
    return Math.round((prev / HS.maAverage) * 100);
  }

  function schoolById(id) {
    return HS.boston.find((s) => s.id === id);
  }

  function maById(id) {
    return HS.massachusetts.find((s) => s.id === id);
  }

  function scoreParts(s) {
    const parts = [];
    const add = (points, label, kind) => {
      if (points) parts.push({ points, label, kind });
    };
    if (s.asthma) {
      add(Math.round(s.asthma.pctile * 0.35), `Pediatric asthma, ${s.asthma.pctile}th percentile`, "real");
    }
    add(Math.min(s.air.hot, 8) * 4, `${s.air.hot} rooms at or above 78°F this morning`, "real");
    add(Math.min(s.air.co2Over, 2) * 6, `${s.air.co2Over} room at or above 1,000 ppm CO2`, "real");
    const aqPoints = { Deficient: 12, Poor: 8, Fair: 3, Good: 0 }[s.buildbps.aq] || 0;
    add(aqPoints, `2015 air-quality rating: ${s.buildbps.aq}`, "real");
    const ventPoints = { Replace: 8, "Not Present": 8, Deficient: 8, Moderate: 3 }[s.buildbps.vent] || 0;
    add(ventPoints, `2015 ventilation rating: ${s.buildbps.vent}`, "real");
    if (s.cooling.council) add(10, "On the 2025 City Council cooling list", "real");
    else if (s.cooling.windowsPrimary) add(6, "Windows are the primary ventilation", "real");
    if (s.water.dns) add(6, "A fixture could not be sampled (no flow or did not work)", "real");
    if (s.lowIncome >= 0.8) add(6, `Low-income share ${pct(s.lowIncome)}`, "derived");
    else if (s.lowIncome >= 0.6) add(3, `Low-income share ${pct(s.lowIncome)}`, "derived");
    if (s.condition === "Poor") add(6, "2015 overall building condition: Poor", "real");
    return parts;
  }

  function totalScore(s) {
    return scoreParts(s).reduce((sum, part) => sum + part.points, 0);
  }

  function ranked() {
    return HS.boston.slice().sort((a, b) => {
      const diff = totalScore(b) - totalScore(a);
      if (diff) return diff;
      if (b.air.hot !== a.air.hot) return b.air.hot - a.air.hot;
      return (b.asthma?.pctile || 0) - (a.asthma?.pctile || 0);
    });
  }

  function cell(value) {
    if (value === "hidden") return `<span class="badge needed">Under 5</span>`;
    return esc(value);
  }

  function setPressed() {
    document.getElementById("region-boston").setAttribute("aria-pressed", String(state.region === "boston"));
    document.getElementById("region-ma").setAttribute("aria-pressed", String(state.region === "ma"));
    ["parent", "committee", "bots"].forEach((name) => {
      const button = document.getElementById("nav-" + name);
      if (state.view === name) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
  }

  function layersTable() {
    const rows = HS.layers.map((row) => `
      <tr>
        <th scope="row">${esc(row[0])}</th>
        <td>${esc(row[1])}</td>
        <td>${esc(row[2])}</td>
        <td>${esc(row[3])}</td>
      </tr>`).join("");
    return `
      <div class="sheet" id="layers">
        <p class="kicker">What exists at each level</p>
        <h2>Data layers</h2>
        <p class="lede">Boston is the deep layer. Massachusetts is the next layer. National coverage comes later. Order of work: Boston, then the rest of Massachusetts, then the country.</p>
        <div class="scroll">
          <table class="layers">
            <thead>
              <tr><th>Layer</th><th>Boston</th><th>Other Massachusetts districts</th><th>National</th></tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>`;
  }

  function metricAir(s) {
    const hot = s.air.hot > 0;
    const rooms = s.air.hotRooms.map((room) => {
      const note = room[2] ? ` — ${esc(room[2])}` : "";
      return `<li>${esc(room[0])}: ${esc(room[1])}°F${note}</li>`;
    }).join("");
    return `
      <article class="metric ${hot ? "alert" : ""}">
        <div class="row">${badge("real", "REAL")} <span class="fine">Temperature</span></div>
        <p class="num">${esc(s.air.tempMed)}°F <span class="fine">median</span></p>
        <p>${hot ? badge("hot", "High") : badge("ok", "Typical")} Highest ${esc(s.air.tempHigh)}°F in ${esc(s.air.tempRoom)}</p>
        <p>${s.air.hot ? `${esc(s.air.hot)} rooms at or above 78°F. TerraBase calls 78°F the start of High.` : "No fresh sensor at or above 78°F."}</p>
        ${rooms ? `<details open><summary>Rooms at or above 78°F</summary><ul>${rooms}</ul></details>` : ""}
        <p class="fine">TerraBase, Dec 5, 2026, about 10:09 AM ET. <a href="https://bostonschoolsiaq.terrabase.com/">bostonschoolsiaq.terrabase.com</a></p>
      </article>
      <article class="metric">
        <div class="row">${badge("real", "REAL")} <span class="fine">Carbon dioxide</span></div>
        <p class="num">${esc(s.air.co2Med)} <span class="fine">ppm median</span></p>
        <p>${s.air.co2Band === "Moderate" ? badge("warn", "Moderate") : badge("ok", "Typical")} Highest classroom ${esc(s.air.co2High)} ppm in ${esc(s.air.co2Room)}</p>
        <p>${esc(s.air.co2N)} fresh sensors. ${esc(s.air.co2Stale)} left out because the connection was lost, the sensor was in maintenance, or the reading was from before Dec 4.</p>
        <p class="fine">TerraBase bands: typical under 1,000 ppm, moderate from 1,000 to 2,000.</p>
      </article>
      <article class="metric">
        <div class="row">${badge("real", "REAL")} <span class="fine">PM2.5</span></div>
        <p class="num">${esc(s.air.pmMed)} <span class="fine">µg/m³ median</span></p>
        <p>${badge("ok", "Typical")} Highest classroom ${esc(s.air.pmHigh)} µg/m³ in ${esc(s.air.pmRoom)}</p>
        <p class="fine">TerraBase calls PM2.5 moderate starting at 17.5 µg/m³. These classroom readings are under that line.</p>
      </article>
      <article class="metric">
        <div class="row">${badge("real", "REAL")} <span class="fine">Cooling</span></div>
        <p class="num" style="font-size:1.45rem">${s.cooling.council ? "On the cooling list" : (s.cooling.windowsPrimary ? "Windows" : esc(s.cooling.hvac))}</p>
        <p>${esc(s.cooling.plain)}</p>
        <p class="fine">City Council 2025 docket 0149 names 10 schools. A 2026 docket says 8 buildings still lack full cooling and does not name them.</p>
      </article>`;
  }

  function asthmaBlock(s) {
    if (!s.asthma) {
      return `
        <section class="panel">
          <h3>Student asthma</h3>
          <p>${badge("needed", "NOT IN FILE")}</p>
          <p>${esc(s.asthmaNote)}</p>
          <p class="fine"><a href="https://www.mass.gov/info-details/cumulative-impact-analysis-in-air-quality-permitting">MassDEP Cumulative Impact Analysis</a>, school-nurse file updated Dec 5, 2025. Massachusetts average in that file: ${HS.maAverage}%.</p>
        </section>`;
    }
    const adult = s.adult && s.adult.prev
      ? `<p class="fine">Adults in ${esc(s.adult.tract)}: ${esc(s.adult.prev)}% current asthma (95% CI ${esc(s.adult.ci)}). ${badge("real", "REAL")} CDC PLACES 2025. Neighborhood context, not the student rate.</p>`
      : "";
    return `
      <section class="panel">
        <h3>Student asthma</h3>
        <p class="num" style="font-family:var(--serif);font-size:2rem;margin:4px 0">${esc(s.asthma.prev)}%</p>
        <p>${badge("real", "REAL")} ${esc(s.asthma.pctile)}th percentile of Massachusetts schools. About ${ofState(s.asthma.prev)}% of the state average (${HS.maAverage}%).</p>
        <p>Average case count ${esc(s.asthma.cases)}. Average enrollment in the surveillance file ${esc(s.asthma.enr)}. School code ${esc(s.asthma.code)}.</p>
        ${s.asthmaNote ? `<p>${esc(s.asthmaNote)}</p>` : ""}
        ${s.deseNote ? `<p>${badge("derived", "DERIVED")} ${esc(s.deseNote)}</p>` : ""}
        ${adult}
        <p class="fine">MA DPH school-nurse pediatric asthma surveillance, published in the MassDEP file updated Dec 5, 2025. The file is the K–8 table. <a href="https://www.mass.gov/info-details/cumulative-impact-analysis-in-air-quality-permitting">mass.gov source</a>.</p>
      </section>`;
  }

  function waterBlock(s) {
    if (!s.water.found) {
      return `
        <section class="panel pending-slot">
          <h3>Drinking water</h3>
          <p>${badge("needed", "FILE MISSING")}</p>
          <p>${esc(s.water.plain)}</p>
          <p class="fine">BPS SY2025–26 annual results, 110 school PDFs. <a href="https://www.bostonpublicschools.org/students-families/bps-water/boston-school-water-quality">bostonpublicschools.org/students-families/bps-water</a></p>
        </section>`;
    }
    return `
      <section class="panel">
        <h3>Drinking water</h3>
        <p>${badge("real", "REAL")} ${s.water.dns ? badge("warn", "Fixture out") : badge("ok", "Under action level")}</p>
        <p>Tested ${esc(s.water.date)}. Highest lead: ${esc(s.water.leadHigh)}. Highest copper: ${esc(s.water.copperHigh)}.</p>
        <p>${esc(s.water.plain)}</p>
        <p class="fine">Action levels printed on the BPS table: 15 µg/L lead, 1,300 µg/L copper. This draft reads the PDF for this school. The other tables in the folder of 110 are not all transcribed yet.</p>
      </section>`;
  }

  function familyAlert(s) {
    if (!state.asthma) return "";
    const bits = [];
    if (s.air.hot) {
      const hottest = s.air.hotRooms.filter((room) => !String(room[0]).toLowerCase().includes("nurse")).slice(0, 2)
        .map((room) => `${room[0]} at ${room[1]}°F`).join(" and ");
      bits.push(`${s.air.hot} rooms were at or above 78°F this morning${hottest ? `, including ${hottest}` : ""}.`);
    }
    if (s.air.co2Over) bits.push(`${s.air.co2Room} was at ${s.air.co2High} ppm CO2, which TerraBase calls moderate.`);
    if (s.air.fault) bits.push("One CO2 sensor reported a number that cannot be used. It is listed separately as a sensor fault.");
    if (!bits.length) bits.push("This morning’s fresh classroom readings are in TerraBase’s typical band for CO2, PM2.5, and temperature.");
    if (s.asthma) bits.push(`The school-nurse file lists student asthma at ${s.asthma.prev}%, the ${s.asthma.pctile}th percentile in Massachusetts.`);
    return `
      <div class="alert-box" id="asthma-alert">
        <p><strong>Family asthma note.</strong> Saved only in this browser. It is not sent anywhere.</p>
        <p>${bits.map(esc).join(" ")}</p>
        <p>A practical step is to tell the school nurse, carry the inhaler the child’s clinician recommended, and ask the school to check any room named above. This is not medical advice.</p>
      </div>`;
  }

  function bostonCard(s) {
    return `
      <article class="sheet" id="school-card">
        <div class="identity">
          <div>
            <p class="kicker">${esc(s.id)} · ${esc(s.neighborhood)}</p>
            <h1>${esc(s.name)}</h1>
            <p class="meta">${esc(s.address)} · Built ${esc(s.yearBuilt)} · ${esc(s.grades)} · Building enrollment ${esc(s.enrollment)} in SY2026 ${badge("derived", "DERIVED")}</p>
            <p class="meta">Low-income share ${pct(s.lowIncome)} ${badge("derived", "DERIVED")} · 2015 overall condition ${esc(s.condition)} ${badge("real", "REAL")}</p>
          </div>
        </div>
        ${familyAlert(s)}
        <div class="metrics">${metricAir(s)}</div>
        ${s.air.fault ? `<div class="alert-box"><p><strong>Sensor check.</strong> ${badge("inferred", "INFERRED")} ${esc(s.air.fault)}</p></div>` : ""}
        <div class="split">
          <section class="panel">
            <h3>Ventilation and air, 2015</h3>
            <p>${badge("real", "REAL")} Ventilation distribution: <strong>${esc(s.buildbps.vent)}</strong>. Educational ventilation: ${esc(s.buildbps.ventEd)}. Air quality: <strong>${esc(s.buildbps.aq)}</strong>.</p>
            <p class="fine">BuildBPS facilities assessment, 2015–16. These ratings are a decade old. They are the last public system-by-system visit in the hackathon files, not a 2026 inspection.</p>
          </section>
          ${asthmaBlock(s)}
        </div>
        <div class="split" style="margin-top:10px">
          ${waterBlock(s)}
          <section class="panel">
            <h3>Simulated maintenance file</h3>
            ${s.simulated
              ? `<p>${badge("sim", "SIMULATED")} ${esc(s.simulated)}</p>`
              : `<p>${badge("sim", "SIMULATED")} No conflicting simulated finding is highlighted for this building in the draft. Simulated work orders are still not real tickets.</p>`}
          </section>
        </div>
        <label class="switch">
          <input type="checkbox" id="asthma-toggle" ${state.asthma ? "checked" : ""}>
          <span>
            <strong>My child has asthma</strong>
            <small class="fine" style="display:block">Saved only in this browser with localStorage. It is never sent to a server. Turn it on for a note written from the readings above.</small>
          </span>
        </label>
        <div class="actions">
          <button type="button" class="primary" data-action="letter" data-letter="records">Draft a records request</button>
          <button type="button" class="ghost" data-action="letter" data-letter="plan504">Draft a 504-plan request</button>
        </div>
        <form id="report-form">
          <label class="stack">Report a condition, anonymously
            <select name="kind" id="report-kind">
              <option>Too hot</option>
              <option>Stuffy air</option>
              <option>Water fountain off</option>
              <option>Something else</option>
            </select>
          </label>
          <button type="submit" class="ghost">Save the note on this device</button>
          <p class="fine">This draft does not send the note. On the committee page, any condition reported by fewer than 5 people is hidden.</p>
          <p id="report-status" class="fine" role="status">${esc(state.reportSaved)}</p>
        </form>
      </article>`;
  }

  function neededRows(schoolName, district) {
    const rows = [
      ["Classroom sensors", "CO2, PM2.5, and temperature by room"],
      ["Cooling", "Which rooms have mechanical cooling"],
      ["Drinking water", "Lead and copper by fixture, including fixtures that could not be sampled"],
      ["Work orders", "Heat, ventilation, and fountain tickets for the last two school years"]
    ];
    return rows.map((row) => `
      <div class="needed">
        <div>
          <strong>${esc(row[0])}</strong>
          <div class="fine">${esc(row[1])}</div>
        </div>
        ${badge("needed", "District data needed")}
      </div>`).join("");
  }

  function stateCard(m) {
    if (m.card) return bostonCard(schoolById(m.card)) + `
      <p class="banner">This Boston school has district layers. The same card is in the Boston region.</p>`;
    const small = m.small || m.enr < 50
      ? `<p>The surveillance enrollment is ${esc(m.enr)}. A high percent in a small file can sit at the top of the percentile list. Read the percent next to the enrollment.</p>`
      : `<p>Average enrollment in the surveillance file: ${esc(m.enr)}.</p>`;
    const bostonGap = m.bps
      ? `<p class="banner">This is a Boston school. Classroom sensors, cooling, and BPS water tests exist for the district. This draft does not have a family card for this particular school yet.</p>`
      : `<p class="banner">Classroom sensors and cooling status are Boston-specific in this draft. For ${esc(m.district)}, those layers are a records request to the district.</p>
         <div class="needed-grid">${neededRows(m.name, m.district)}</div>
         <div class="actions"><button type="button" class="primary" data-action="letter" data-letter="district">Draft a records request to ${esc(m.district)}</button></div>`;
    return `
      <article class="sheet" id="school-card">
        <p class="kicker">${esc(m.district)} · DESE ${esc(m.code)}</p>
        <h1>${esc(m.name)}</h1>
        <p class="lede">Statewide screen. The number below is the real school-nurse prevalence. Sensors and cooling are filled only when the district has published them.</p>
        <div class="metrics">
          <article class="metric">
            <div class="row">${badge("real", "REAL")} <span class="fine">Pediatric asthma</span></div>
            <p class="num">${esc(m.prev)}%</p>
            <p>${esc(m.pctile)}th percentile in Massachusetts. About ${ofState(m.prev)}% of the state average (${HS.maAverage}%).</p>
            ${small}
            <p class="fine">MA DPH via MassDEP Cumulative Impact Analysis, file updated Dec 5, 2025. About 1,565 schools. <a href="https://www.mass.gov/info-details/cumulative-impact-analysis-in-air-quality-permitting">Source</a>.</p>
          </article>
          <article class="metric">
            <div class="row">${badge("needed", "NOT IN THIS DRAFT")} <span class="fine">Outdoor heat</span></div>
            <p>The National Weather Service forecast at api.weather.gov can be joined on the school’s coordinates. No key is required. It is not drawn on this draft.</p>
          </article>
        </div>
        ${state.asthma ? `<div class="alert-box" id="asthma-alert"><p><strong>Family asthma note.</strong> Saved only in this browser.</p><p>The school-nurse file lists student asthma at ${esc(m.prev)}%. Classroom readings are not on this card. The records request below asks the district for air, heat, and water.</p></div>` : ""}
        <label class="switch">
          <input type="checkbox" id="asthma-toggle" ${state.asthma ? "checked" : ""}>
          <span><strong>My child has asthma</strong><small class="fine" style="display:block">Saved only in this browser. Never sent.</small></span>
        </label>
        ${bostonGap}
        <div class="actions">
          <button type="button" class="ghost" data-action="letter" data-letter="plan504">Draft a 504-plan request</button>
        </div>
      </article>`;
  }

  function renderParent() {
    if (state.region === "boston") {
      const list = HS.boston.filter((s) => {
        const q = state.query.trim().toLowerCase();
        if (!q) return true;
        return (s.name + s.neighborhood + s.id).toLowerCase().includes(q);
      }).sort((a, b) => a.name.localeCompare(b.name));
      const current = schoolById(state.bostonId) || HS.boston[0];
      const items = list.map((s) => `
        <li><button type="button" data-action="pick-boston" data-id="${esc(s.id)}" aria-current="${s.id === current.id}">
          ${esc(s.name)}
          <small>${esc(s.neighborhood)} · ${s.air.hot ? s.air.hot + " rooms at or above 78°F" : "Under 78°F at 10 AM"} · asthma ${s.asthma ? s.asthma.prev + "%" : "not in K–8 file"}</small>
        </button></li>`).join("");
      viewEl.innerHTML = `
        <div class="layout">
          <aside class="sheet">
            <p class="kicker">Boston · 10 of 141 buildings</p>
            <h2>Choose a school</h2>
            <label class="stack">Search
              <input class="search" id="school-search" type="search" value="${esc(state.query)}" placeholder="School or neighborhood">
            </label>
            <ul class="school-list">${items || "<li>No school matches.</li>"}</ul>
            <p class="fine">Joined slice for the draft: TerraBase sensors, BuildBPS 2015, the nurse-file asthma rate, and the SY2025–26 water PDF when the folder has one.</p>
          </aside>
          <div>${bostonCard(current)}</div>
        </div>
        ${layersTable()}`;
      return;
    }
    const list = HS.massachusetts.filter((s) => {
      const q = state.query.trim().toLowerCase();
      if (!q) return true;
      return (s.name + s.district).toLowerCase().includes(q);
    });
    const current = maById(state.maId) || HS.massachusetts[0];
    const items = list.map((s) => `
      <li><button type="button" data-action="pick-ma" data-id="${esc(s.id)}" aria-current="${s.id === current.id}">
        ${esc(s.name)}
        <small>${esc(s.district)} · ${esc(s.prev)}% · ${esc(s.pctile)}th percentile</small>
      </button></li>`).join("");
    viewEl.innerHTML = `
      <div class="layout">
        <aside class="sheet">
          <p class="kicker">Massachusetts · 12 of about 1,565</p>
          <h2>Choose a school</h2>
          <label class="stack">Search
            <input class="search" id="school-search" type="search" value="${esc(state.query)}" placeholder="School or district">
          </label>
          <ul class="school-list">${items}</ul>
          <p class="fine">Picked to show the top of the nurse file, a large middle school, Boston schools, and districts near the state average. Not a ranking of every district.</p>
        </aside>
        <div>${stateCard(current)}</div>
      </div>
      ${layersTable()}`;
  }

  function renderCommittee() {
    if (state.region === "ma") {
      const rows = HS.massachusetts.map((s) => {
        const sensors = s.card
          ? "Open the Boston card"
          : s.bps
            ? "Boston data exists; card not built"
            : "District data needed";
        return `
          <tr class="pick" data-action="expand-ma" data-id="${esc(s.id)}" aria-selected="${state.maExpanded === s.id}">
            <td>${esc(s.pctile)}</td>
            <td><strong>${esc(s.name)}</strong><div class="fine">${esc(s.district)} · ${esc(s.code)}</div></td>
            <td>${esc(s.prev)}%</td>
            <td>${ofState(s.prev)}% of MA</td>
            <td>${esc(s.enr)}</td>
            <td>${esc(sensors)}</td>
          </tr>
          ${state.maExpanded === s.id ? `<tr><td colspan="6"><p>${esc(s.name)} is in the MA DPH school-nurse file updated Dec 5, 2025. ${s.bps ? "Boston can fill sensors, cooling, and fixture tests from public sources." : "A state agency can see the asthma percentile today. Classroom air, cooling, and fixture-level lead stay with the district until it shares them."} ${s.enr < 50 ? "Surveillance enrollment is small, so read the percent with the count." : ""}</p>
            ${s.card ? `<button type="button" class="ghost" data-action="open-card" data-id="${esc(s.card)}">Open the Boston family card</button>` : `<button type="button" class="ghost" data-action="letter" data-letter="district">Draft a data-sharing request to ${esc(s.district)}</button>`}
          </td></tr>` : ""}`;
      }).join("");
      viewEl.innerHTML = `
        <article class="sheet">
          <p class="kicker">Massachusetts · for DESE, DPH, or MSBA</p>
          <h1>Schools by student asthma percentile</h1>
          <p class="lede">Twelve real rows from the school-nurse file of about 1,565 schools. Sorted by percentile. A full district rollup is the next wiring step. Classroom sensors are not a statewide layer.</p>
          <div class="scroll">
            <table>
              <thead>
                <tr><th>Percentile</th><th>School</th><th>Asthma</th><th>Vs state 10.5%</th><th>Surveillance enrollment</th><th>Air, heat, water</th></tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>
          <div class="actions"><button type="button" class="primary" onclick="window.print()">Print this view</button></div>
        </article>
        ${signOff("Statewide asthma slice, draft of Dec 5, 2026")}
        ${layersTable()}`;
      return;
    }

    const rows = ranked().map((s, index) => {
      const parts = scoreParts(s).map((part) => `<span class="chip">${badge(part.kind, part.kind === "real" ? "REAL" : "DERIVED")} +${part.points} ${esc(part.label)}</span>`).join("");
      return `
        <tr class="pick" data-action="expand-boston" data-id="${esc(s.id)}" aria-selected="${state.expanded === s.id}">
          <td>${index + 1}</td>
          <td><strong>${esc(s.name)}</strong><div class="fine">${esc(s.neighborhood)} · ${esc(s.id)}</div></td>
          <td class="score">${totalScore(s)}</td>
          <td>${esc(s.why)}</td>
          <td>${s.asthma ? esc(s.asthma.prev) + "%" : "—"}</td>
          <td>${esc(s.air.hot)}</td>
          <td>${s.flags.map((flag) => `<div>${esc(flag)}</div>`).join("")}</td>
        </tr>
        ${state.expanded === s.id ? `<tr><td colspan="7"><p><strong>Why this score.</strong> Points are additive and shown so a committee member can argue with them.</p><div class="chips">${parts}</div><p class="fine">Simulated work orders never add points. A missing water PDF does not add points either. It is a gap, not a lead result.</p></td></tr>` : ""}`;
    }).join("");

    const reportRows = HS.boston.map((s) => {
      const report = HS.reports.find((item) => item.id === s.id);
      return `<tr><th scope="row">${esc(s.name)}</th><td>${cell(report.hot)}</td><td>${cell(report.stuffy)}</td><td>${cell(report.fountain)}</td></tr>`;
    }).join("");

    viewEl.innerHTML = `
      <article class="sheet">
        <p class="kicker">Boston School Committee packet · draft</p>
        <h1>Buildings in this health slice</h1>
        <p class="lede">Ten buildings, ranked with a published point rule. This is a discussion draft, not a capital decision. The full set is 141 buildings. Points use this morning’s sensors, the 2015 ratings, the nurse-file asthma percentile, the City Council cooling list, fixture problems, low-income share, and a Poor overall rating.</p>
        <div class="scroll">
          <table>
            <thead>
              <tr><th>#</th><th>Building</th><th>Score</th><th>Why</th><th>Student asthma</th><th>Rooms ≥78°F</th><th>Flags</th></tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
        <div class="actions">
          <button type="button" class="ghost" data-action="view" data-view="parent">Open the family card for the selected building</button>
          <button type="button" class="primary" onclick="window.print()">Print the meeting packet</button>
        </div>
      </article>
      <article class="sheet" id="anomalies">
        <p class="kicker">Data check</p>
        <h2>Conflicts a person should see</h2>
        <div class="finding">
          <p>${badge("real", "REAL")} ${badge("inferred", "INFERRED")} <strong>TechBoston Room 312A, CO2 98,090 ppm</strong> at 10:08 AM ET, sensor DHS-3-312ACR, TerraBase status High.</p>
          <p>Reason: that reading is far above a occupied classroom. The next fresh reading in the same building is 1,319 ppm in Room 319. The family card uses 1,319. The 98,090 stays in the evidence log. Status: needs human review before any rule hides it for good.</p>
        </div>
        <div class="finding" style="margin-top:8px">
          <p>${badge("sim", "SIMULATED")} <strong>TechBoston boiler.</strong> Simulated systems rate the boiler Good. Simulated work orders include 98 Emergency HVAC tickets from 2024 through 2026, including “No heat building-wide.” Both sides are simulated. They conflict. They do not change the sensor numbers.</p>
        </div>
        <div class="finding" style="margin-top:8px">
          <p>${badge("real", "REAL")} ${badge("sim", "SIMULATED")} <strong>Hernandez heat, sources agree.</strong> Real sensors show classrooms at 90°F and 89°F on a December morning. The simulated heating note says radiator valves are seized and some rooms overheat. Agreement is not proof. The 96°F nurse’s office reading still needs someone in the room.</p>
        </div>
        <div class="finding" style="margin-top:8px">
          <p>${badge("derived", "DERIVED")} <strong>Kenny school code.</strong> The building file lists DESE 00350167. The nurse file uses 00350167 for UP Academy Holland and 00350328 for Kenny Elementary. Asthma on the Kenny card is joined by name.</p>
        </div>
      </article>
      <article class="sheet">
        <p class="kicker">Families · anonymous</p>
        <h2>Parent reports</h2>
        <p class="lede">Seeded for the draft so the suppression rule is visible. A count under 5 is shown as “Under 5” and the number is not in the page. No child health information is included. The asthma toggle never reaches this table.</p>
        <div class="scroll">
          <table>
            <thead><tr><th>School</th><th>Too hot</th><th>Stuffy air</th><th>Fountain off</th></tr></thead>
            <tbody>${reportRows}</tbody>
          </table>
        </div>
      </article>
      ${signOff("Boston health slice, draft of Dec 5, 2026")}
      ${layersTable()}`;
  }

  function signOff(title) {
    const done = state.signed;
    return `
      <article class="sheet" id="signoff">
        <p class="kicker">Human sign-off</p>
        <h2>Approve a version</h2>
        <p>Packet: ${esc(title)}. A staff member signs that they reviewed the badges. Simulated rows are not real conditions. Signing approves the packet for discussion.</p>
        ${done ? `<div class="alert-box" id="signed-banner"><p><strong>Signed.</strong> ${esc(done.version)} by ${esc(done.name)}, ${esc(done.role)}, ${esc(done.when)}.</p><p class="fine">Audit line kept in this browser only. The next build writes the audit log on the server.</p></div>` : `
          <form id="sign-form">
            <label class="stack">Name <input id="sign-name" type="text" autocomplete="name" required></label>
            <label class="stack">Role
              <select id="sign-role">
                <option>Facilities staff</option>
                <option>Committee staff</option>
                <option>School nurse liaison</option>
              </select>
            </label>
            <button type="submit" class="primary">Sign this version</button>
            <p class="fine">This draft keeps the signature in the browser. It does not file anything with the district.</p>
          </form>`}
      </article>`;
  }

  function renderBots() {
    const bots = [
      ["Ingest", "Pull TerraBase, the nurse file, and the water PDFs. Join them to BUILDING_ID. Flag stale sensors and implausible CO2.", "Illustrated from the Dec 5, 10:12 AM ET pull. 121 sites, 114 joined, 7 names still ambiguous. Not a scheduled server run."],
      ["Data check", "Label real, derived, simulated, and inferred. When sources conflict, write the reason and the evidence, then send it to a person.", "Illustrated. Four checks are on the committee screen: TechBoston CO2, TechBoston boiler, Hernandez heat, Kenny school code."],
      ["Parent report", "Build the family card, the asthma note, and the two letter drafts.", "Illustrated. The cards on the Families screen are the output of this draft."],
      ["Committee report", "Rank buildings, explain the points, suppress small counts, and hold a version for sign-off.", "Illustrated. The packet is the Boston table. The state table is the same bot aimed at the nurse file."]
    ];
    const cards = bots.map((bot) => `
      <article class="bot">
        <h3>${esc(bot[0])}</h3>
        <p>${esc(bot[1])}</p>
        <p>${badge("needed", "Draft status")} ${esc(bot[2])}</p>
      </article>`).join("");
    const approved = state.rule === "approved";
    viewEl.innerHTML = `
      <article class="sheet">
        <p class="kicker">Four bots · one learning loop</p>
        <h1>Bots and feedback</h1>
        <p class="lede">Each bot will have a runbook, a command, and an HTTP endpoint. This screen is the control layout. Status here is illustrated from today’s files. Nothing on this page has been run by a server.</p>
        <div class="bots">${cards}</div>
      </article>
      <article class="sheet" id="finding">
        <p class="kicker">Example output · data-check bot</p>
        <h2>TechBoston CO2 reading</h2>
        <div class="finding">
          <p><strong>Room 312A reported 98,090 ppm at 10:08 AM ET on Dec 5, 2026.</strong></p>
          <p>Sensor DHS-3-312ACR. TerraBase status High. ${badge("real", "REAL")} reading. ${badge("inferred", "INFERRED")} fault. The family card already shows 1,319 ppm from Room 319 instead.</p>
        </div>
        <form id="feedback-form">
          <div class="feedback" role="group" aria-label="Feedback">
            ${["Correct", "Wrong", "Needs edit", "Missing evidence"].map((label) => `
              <button type="button" data-action="verdict" data-verdict="${esc(label)}" aria-pressed="${state.verdict === label}">${esc(label)}</button>`).join("")}
          </div>
          <label class="stack">Role
            <select id="feedback-role">
              <option ${state.role === "Parent" ? "selected" : ""}>Parent</option>
              <option ${state.role === "Facilities staff" ? "selected" : ""}>Facilities staff</option>
              <option ${state.role === "Committee member" ? "selected" : ""}>Committee member</option>
            </select>
          </label>
          <label class="stack">Comment
            <textarea id="feedback-comment" placeholder="What should change?">${esc(state.comment)}</textarea>
          </label>
          <label class="stack">Corrected value, optional
            <input id="feedback-value" type="text" value="${esc(state.corrected)}">
          </label>
          <button type="submit" class="primary">Save feedback</button>
          <p class="fine">In this draft, feedback stays in the browser. The next build stores it for the bots.</p>
        </form>
        <h3>Feedback already on this finding</h3>
        <ul>
          <li>Facilities staff · Wrong · “98,090 ppm cannot be the number families see. Outdoor CO2 is about 420 ppm. Treat the sensor as a fault and keep the raw reading in the log.”</li>
          ${state.extraFeedback.map((item) => `<li>${esc(item)}</li>`).join("")}
        </ul>
      </article>
      <article class="sheet">
        <p class="kicker">Learned rules</p>
        <h2>Proposed rule</h2>
        <div class="rule ${approved ? "approved" : ""}" id="rule-panel">
          <p>${approved ? badge("ok", "Approved") : badge("warn", "Awaiting approval")} <strong id="rule-status">${approved ? "Approved for the next ingest" : "Proposed · awaiting facilities approval"}</strong></p>
          <p>Rule TB-CO2-001. If a classroom CO2 reading is above 5,000 ppm, label it a sensor fault, keep the raw reading in the evidence log, and do not use it as the number families see. Use the next-highest fresh reading.</p>
          <p class="fine">Created from the facilities-staff feedback above. A rule does not turn on until a person approves it. Version 0.1 of the rule.</p>
          <div class="compare">
            <div>
              <p class="kicker">Before</p>
              <p>Family card highest CO2: <strong>98,090 ppm</strong>, status High.</p>
            </div>
            <div>
              <p class="kicker">After</p>
              <p>Family card highest CO2: <strong>1,319 ppm</strong> in Room 319. 98,090 ppm stays in the log as a sensor fault.</p>
            </div>
          </div>
          ${approved
            ? `<p id="rule-result">Approved in this browser. A real bot run would apply the rule on the next ingest. That run is not wired in this draft. The family card already follows the “after” number, because 98,090 ppm was not shown as the family figure.</p>`
            : `<button type="button" class="primary" id="approve-rule" data-action="approve">Approve rule</button>`}
        </div>
        <p class="fine" style="margin-top:12px">Also waiting on people, not yet a rule: 7 TerraBase site names match more than one building, including “Eliot K-8 Innovation School - Intermediate.” A join override would be the same kind of approved rule.</p>
      </article>
      ${layersTable()}`;
  }

  function render() {
    setPressed();
    if (state.view === "parent") renderParent();
    else if (state.view === "committee") renderCommittee();
    else renderBots();
    const search = document.getElementById("school-search");
    if (search && document.activeElement === search) {
      const length = search.value.length;
      search.setSelectionRange(length, length);
    }
  }

  function letterHtml() {
    const boston = state.region === "boston" ? schoolById(state.bostonId) : null;
    const ma = state.region === "ma" ? maById(state.maId) : null;
    const linked = ma && ma.card ? schoolById(ma.card) : null;
    const s = boston || linked;
    const date = "December 5, 2026";
    if (state.letter === "records" && s) {
      return {
        title: "Records request",
        body: `
          <p>${date}</p>
          <p>Public Records Access Officer<br>Boston Public Schools</p>
          <p>Re: Records for ${esc(s.name)}, ${esc(s.address)}, building ${esc(s.id)}</p>
          <p>I am a parent or caregiver. Please provide existing records for this building for this school year and the previous one:</p>
          <ol>
            <li>Indoor air readings by room for carbon dioxide, PM2.5, temperature, and humidity, and any note on sensors that were offline.</li>
            <li>Drinking-water lead and copper results by fixture, including fixtures marked did-not-sample and the reason.</li>
            <li>Work orders for heat, cooling, ventilation, and drinking fountains.</li>
            <li>Any ventilation, air-quality, or cooling assessment newer than the 2015 BuildBPS visit.</li>
          </ol>
          <p>Public readings I have already seen, so staff can point me to the underlying record: median CO2 ${esc(s.air.co2Med)} ppm; highest classroom CO2 ${esc(s.air.co2High)} ppm in ${esc(s.air.co2Room)}; ${esc(s.air.hot)} rooms at or above 78°F; water note: ${esc(s.water.plain)}</p>
          <p>I am asking for existing records. This draft is not a filing until I send it. It was prepared with Healthy Schools, a hackathon tool, and it is not Boston Public Schools policy.</p>
          <p>[Name]<br>[Email or phone]</p>`
      };
    }
    if (state.letter === "district") {
      const m = ma || { name: "the school", district: "the district", prev: "", pctile: "", code: "" };
      return {
        title: "Records request to the district",
        body: `
          <p>${date}</p>
          <p>Public records officer<br>${esc(m.district)} Public Schools</p>
          <p>Re: Air, heat, and drinking-water records for ${esc(m.name)} (DESE ${esc(m.code)})</p>
          <p>I am a parent or caregiver, or I work for a state agency assembling a public briefing. The Massachusetts school-nurse file lists pediatric asthma at ${esc(m.prev)}% for this school, the ${esc(m.pctile)}th percentile, against a state average of ${HS.maAverage}%.</p>
          <p>Please provide existing records for the current and previous school year: classroom carbon dioxide, PM2.5, and temperature; which rooms have mechanical cooling; drinking-water lead and copper by fixture, including fixtures that could not be sampled; and work orders for heat, ventilation, and fountains.</p>
          <p>Classroom sensors from Boston’s public TerraBase network do not cover this district. This draft is not a filing until it is sent.</p>
          <p>[Name]<br>[Email or phone]</p>`
      };
    }
    const name = s ? s.name : (ma ? ma.name : "the school");
    const facts = s
      ? `<li>This morning’s median classroom CO2 was ${esc(s.air.co2Med)} ppm, and the highest classroom reading used on the family card was ${esc(s.air.co2High)} ppm in ${esc(s.air.co2Room)}.</li>
         <li>${esc(s.air.hot)} rooms were at or above 78°F.</li>
         <li>Drinking water: ${esc(s.water.plain)}</li>`
      : `<li>The school-nurse file lists pediatric asthma at ${esc(ma.prev)}% (${esc(ma.pctile)}th percentile). I do not yet have classroom air or fixture tests, and I am asking the school to review the records it holds.</li>`;
    return {
      title: "504-plan request",
      body: `
        <p>${date}</p>
        <p>Principal and school nurse<br>${esc(name)}</p>
        <p>Re: Request for a meeting about a 504 plan</p>
        <p>I am the parent or caregiver of a student at this school. My child has asthma. I am asking for a meeting to discuss accommodations under Section 504.</p>
        <p>Public information I have seen:</p>
        <ul>${facts}</ul>
        <p>I am asking the team to consider a classroom that is not running hot, a working drinking fountain, notice when a room is stuffy or over 78°F, and a plan with the nurse. The 504 team decides what is appropriate. This letter is a draft for me to edit. It is not medical advice.</p>
        <p>[Name]<br>[Email or phone]</p>`
    };
  }

  function openLetter() {
    const letter = letterHtml();
    document.getElementById("letter-title").textContent = letter.title;
    document.getElementById("letter-body").innerHTML = letter.body;
    document.getElementById("letter-copied").textContent = "";
    dialog.showModal();
  }

  document.getElementById("letter-copy").addEventListener("click", async () => {
    const text = document.getElementById("letter-body").innerText;
    try {
      await navigator.clipboard.writeText(text);
      document.getElementById("letter-copied").textContent = "Copied.";
    } catch (err) {
      document.getElementById("letter-copied").textContent = "Select the letter and copy it from there.";
    }
  });

  document.body.addEventListener("click", (event) => {
    const target = event.target.closest("[data-action]");
    if (!target) return;
    const action = target.dataset.action;
    if (action === "view") {
      state.view = target.dataset.view;
      render();
    } else if (action === "region") {
      state.region = target.dataset.region;
      state.query = "";
      render();
    } else if (action === "pick-boston") {
      state.bostonId = target.dataset.id;
      state.expanded = target.dataset.id;
      render();
    } else if (action === "pick-ma") {
      state.maId = target.dataset.id;
      state.maExpanded = target.dataset.id;
      render();
    } else if (action === "expand-boston") {
      state.expanded = target.dataset.id;
      state.bostonId = target.dataset.id;
      render();
    } else if (action === "expand-ma") {
      state.maExpanded = target.dataset.id;
      state.maId = target.dataset.id;
      render();
    } else if (action === "open-card") {
      state.region = "boston";
      state.view = "parent";
      state.bostonId = target.dataset.id;
      render();
    } else if (action === "letter") {
      state.letter = target.dataset.letter;
      openLetter();
    } else if (action === "verdict") {
      state.verdict = target.dataset.verdict;
      render();
    } else if (action === "approve") {
      state.rule = "approved";
      render();
    }
  });

  document.body.addEventListener("input", (event) => {
    if (event.target.id === "school-search") {
      state.query = event.target.value;
      render();
      const again = document.getElementById("school-search");
      if (again) {
        again.focus();
        const end = again.value.length;
        again.setSelectionRange(end, end);
      }
    } else if (event.target.id === "feedback-comment") state.comment = event.target.value;
    else if (event.target.id === "feedback-value") state.corrected = event.target.value;
    else if (event.target.id === "feedback-role") state.role = event.target.value;
  });

  document.body.addEventListener("change", (event) => {
    if (event.target.id === "asthma-toggle") {
      state.asthma = event.target.checked;
      try {
        localStorage.setItem("hs-asthma-family", state.asthma ? "1" : "0");
      } catch (err) { /* private mode */ }
      render();
    } else if (event.target.id === "feedback-role") state.role = event.target.value;
  });

  document.body.addEventListener("submit", (event) => {
    if (event.target.id === "report-form") {
      event.preventDefault();
      const kind = document.getElementById("report-kind").value;
      state.reportSaved = `Saved on this device: “${kind}.” It was not sent. It will not appear as a count on the committee page unless at least 5 people report the same condition.`;
      render();
    } else if (event.target.id === "sign-form") {
      event.preventDefault();
      const name = document.getElementById("sign-name").value.trim();
      if (!name) return;
      state.signed = {
        name,
        role: document.getElementById("sign-role").value,
        version: state.region === "boston" ? "HS-2026-12-05-boston-r1" : "HS-2026-12-05-ma-r1",
        when: "December 5, 2026"
      };
      render();
    } else if (event.target.id === "feedback-form") {
      event.preventDefault();
      const verdict = state.verdict || "Needs edit";
      const comment = state.comment.trim() || "(no comment)";
      state.extraFeedback.push(`${state.role} · ${verdict} · ${comment}${state.corrected ? " · corrected value " + state.corrected : ""}`);
      state.comment = "";
      render();
    }
  });

  render();
})();
