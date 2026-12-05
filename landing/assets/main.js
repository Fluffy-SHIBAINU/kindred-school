(function () {
  "use strict";
  var root = document.documentElement;
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var rail = document.querySelector(".rail");
  var dots = rail ? Array.prototype.slice.call(rail.querySelectorAll("button")) : [];
  var film = document.getElementById("film");
  var beat = document.querySelector(".beat");

  function setDot(ch) {
    dots.forEach(function (d, i) { d.classList.toggle("on", i === ch); });
  }

  // ---------- Fallback: stacked scenes (reduced motion / libs missing) ----------
  function fallback() {
    root.classList.remove("cine");
    var sections = [document.querySelector(".hero")].concat(Array.prototype.slice.call(document.querySelectorAll(".scene")));
    if ("IntersectionObserver" in window) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          if (e.isIntersecting) setDot(sections.indexOf(e.target));
        });
      }, { threshold: 0.55 });
      sections.forEach(function (s) { io.observe(s); });
      if (beat) new IntersectionObserver(function (es) { rail.classList.toggle("off", es[0].isIntersecting || es[0].boundingClientRect.top < 0); }, { threshold: 0 }).observe(beat);
    }
    document.querySelectorAll(".approve").forEach(function (b) { b.classList.add("is-done"); });
    dots.forEach(function (d, i) {
      d.addEventListener("click", function () { sections[i].scrollIntoView({ behavior: reduce ? "auto" : "smooth" }); });
    });
    setDot(0);
  }

  function start() {
    if (reduce || !window.gsap || !window.ScrollTrigger) { fallback(); return; }
    var gsap = window.gsap, ST = window.ScrollTrigger;
    gsap.registerPlugin(ST);
    root.classList.add("cine");

    // Smooth scroll
    var lenis = null;
    if (window.Lenis) {
      lenis = new window.Lenis({ duration: 1.15, smoothWheel: true });
      lenis.on("scroll", ST.update);
      gsap.ticker.add(function (t) { lenis.raf(t * 1000); });
      gsap.ticker.lagSmoothing(0);
    }
    function scrollToY(y) { if (lenis) lenis.scrollTo(y, { duration: 1.6 }); else window.scrollTo({ top: y, behavior: "smooth" }); }

    document.querySelectorAll('a[href^="#"]').forEach(function (a) {
      a.addEventListener("click", function (e) {
        var id = a.getAttribute("href");
        if (id.length < 2) return;
        var el = document.querySelector(id);
        if (!el) return;
        e.preventDefault();
        scrollToY(id === "#film" ? film.offsetTop + window.innerHeight * 0.55 : el.getBoundingClientRect().top + window.scrollY);
      });
    });

    // Hero: slow camera push + copy drifts away
    gsap.to(".hero-art", { scale: 1.12, yPercent: 6, ease: "none", scrollTrigger: { trigger: ".hero", start: "top top", end: "bottom top", scrub: true } });
    gsap.to(".hero-copy", { y: -80, opacity: 0, ease: "none", scrollTrigger: { trigger: ".hero", start: "20% top", end: "85% top", scrub: true } });

    var scenes = gsap.utils.toArray(".scene");
    var N = scenes.length; // 6
    var unit = 1;
    var tl = gsap.timeline({ defaults: { ease: "none" } });

    // initial states
    scenes.forEach(function (s, i) {
      var q = function (sel) { return s.querySelectorAll(sel); };
      gsap.set(q(".caption, .card-in, .pin-school, .sensor"), { "--rise": "50px", "--o": 0 });
      if (i > 0) gsap.set(s, { visibility: "hidden", "--m0": "-20%", "--m1": "0%" });
    });
    gsap.set(".s1 .bloom", { "--m0": "0%", "--m1": "0%" });
    gsap.set(".s1 .bg-city img", { "--z": 1, "--zo": "58% 42%" });
    gsap.set(".s6 .wash", { "--w0": "-30%", "--w1": "-10%" });

    function rise(s, sel, at, dur) {
      tl.to(s.querySelectorAll(sel), { "--rise": "0px", "--o": 1, duration: dur || 0.22, ease: "power2.out", stagger: 0.06 }, at);
    }
    function leave(s, sel, at) {
      tl.to(s.querySelectorAll(sel), { "--rise": "-30px", "--o": 0, duration: 0.14, ease: "power1.in" }, at);
    }
    function bloomIn(s, at, mx, my) {
      tl.set(s, { visibility: "visible", "--mx": mx || "50%", "--my": my || "50%" }, at);
      tl.to(s, { "--m0": "110%", "--m1": "150%", duration: 0.32, ease: "power2.inOut" }, at);
    }
    function slowZoom(s, at, from, to, origin) {
      var img = s.querySelectorAll(".bg:not(.bg-city) img");
      tl.fromTo(img, { "--z": from, "--zo": origin || "50% 50%" }, { "--z": to, duration: unit, ease: "none" }, at);
    }

    // Scene 1: camera eases down into the city; the school blooms out of the painting
    var s1 = scenes[0];
    tl.addLabel("ch1", 0);
    tl.to(s1.querySelector(".bg-city img"), { "--z": 1.9, duration: 0.55, ease: "power2.in" }, 0);
    tl.to(s1.querySelector(".bloom"), { "--m0": "60%", "--m1": "92%", duration: 0.45, ease: "power2.out" }, 0.3);
    slowZoom(s1, 0.3, 1.12, 1.0, "50% 45%");
    rise(s1, ".pin-school", 0.55, 0.2);
    rise(s1, ".caption", 0.6);

    // Scenes 2–6
    var points = [
      { mx: "70%", my: "45%", zo: "70% 40%" },
      { mx: "30%", my: "40%", zo: "35% 40%" },
      { mx: "58%", my: "40%", zo: "58% 45%" },
      { mx: "28%", my: "30%", zo: "25% 30%" },
      { mx: "50%", my: "50%", zo: "50% 45%" }
    ];
    for (var i = 1; i < N; i++) {
      var s = scenes[i], prev = scenes[i - 1], at = i * unit, p = points[i - 1];
      tl.addLabel("ch" + (i + 1), at);
      leave(prev, ".caption, .card-in, .pin-school, .sensor", at - 0.08);
      bloomIn(s, at, p.mx, p.my);
      slowZoom(s, at, 1.12, 1.0, p.zo);
      rise(s, ".caption", at + 0.22);
      rise(s, ".card-in", at + 0.32, 0.26);
    }
    // Scene 6: sensor re-check, then color washes across the school
    var s6 = scenes[N - 1], a6 = (N - 1) * unit;
    rise(s6, ".sensor", a6 + 0.18, 0.15);
    tl.to(s6.querySelector(".wash"), { "--w0": "115%", "--w1": "140%", duration: 0.45, ease: "power1.inOut" }, a6 + 0.3);
    rise(s6, ".pin6", a6 + 0.2, 0.15);
    tl.to(s6.querySelector(".p-red"), { opacity: 0, duration: 0.12 }, a6 + 0.62);
    tl.fromTo(s6.querySelector(".p-green"), { opacity: 0, scale: 0.7, transformOrigin: "50% 80%" }, { opacity: 1, scale: 1, duration: 0.14, ease: "back.out(2)" }, a6 + 0.62);
    tl.to({}, { duration: 0.25 }); // hold the happy ending

    var total = tl.duration();
    var approves = document.querySelectorAll(".approve");
    var st = ST.create({
      trigger: film,
      start: "top top",
      end: function () { return "+=" + Math.round(window.innerHeight * 1.15 * N); },
      pin: ".stage",
      scrub: 0.8,
      animation: tl,
      anticipatePin: 1,
      onUpdate: function (self) {
        var t = self.progress * total;
        var ch = Math.min(N, Math.max(1, Math.floor(t / unit + 0.0001) + 1));
        setDot(self.progress <= 0 ? 0 : ch);
        if (approves[0]) approves[0].classList.toggle("is-done", t > 2 * unit + 0.75);
        if (approves[1]) approves[1].classList.toggle("is-done", t > 3 * unit + 0.75);
      },
      onLeaveBack: function () { setDot(0); }
    });

    // Rail visibility + chapter 0 in hero
    ST.create({ trigger: ".beat", start: "top 80%", onEnter: function () { rail.classList.add("off"); }, onLeaveBack: function () { rail.classList.remove("off"); } });
    setDot(0);

    dots.forEach(function (d, i) {
      d.addEventListener("click", function () {
        if (i === 0) { scrollToY(0); return; }
        var label = tl.labels["ch" + i] + 0.62;
        scrollToY(st.start + (st.end - st.start) * (label / total));
      });
    });

    // Gentle reveal for lower sections
    gsap.utils.toArray(".beat-line, .beat-sub, .beat-flow, .role, .stat, .final h2").forEach(function (el) {
      gsap.from(el, { y: 28, opacity: 0, duration: 0.8, ease: "power2.out", scrollTrigger: { trigger: el, start: "top 88%" } });
    });

    window.addEventListener("load", function () { ST.refresh(); });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
