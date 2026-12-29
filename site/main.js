// Rolla website: the live flow chart, the question and quiz pickers, scroll reveal, copy
// button, and download links that follow the latest GitHub release. Everything here is
// progressive: the page works without it.
(() => {
  const REPO = "bedeho/rolla";
  // Rolla's server adds one to the day's downloads and sends the browser on to the file on GitHub.
  // It keeps nothing about who downloaded (server/src/counts.ts).
  const DOWNLOADS = "https://rolla-credits.bedeho.workers.dev/download/";
  document.documentElement.classList.add("js");

  // Sticky nav gets a border once the page scrolls.
  const nav = document.querySelector(".nav");
  const onScroll = () => nav?.classList.toggle("is-scrolled", window.scrollY > 8);
  onScroll();
  window.addEventListener("scroll", onScroll, { passive: true });

  // A store the phone app isn't in yet: its button leads nowhere, so it doesn't jump to the top.
  for (const link of document.querySelectorAll("[data-soon]")) link.addEventListener("click", (event) => event.preventDefault());

  // The live flow chart is the app's own, and much larger than the rest of the page together, so
  // it is fetched when the reader gets near it.
  const chart = document.querySelector("[data-chart]");
  if (chart) {
    const open = async () => {
      const status = chart.querySelector("[data-chart-status]");
      status.textContent = "Opening the chart…";
      try {
        const styles = document.createElement("link");
        styles.rel = "stylesheet";
        styles.href = "assets/chart/chart.css";
        const styled = new Promise((resolve, reject) => { styles.onload = resolve; styles.onerror = reject; });
        document.head.append(styles);
        const [{ mountChart }] = await Promise.all([import("./assets/chart/chart.js"), styled]);
        mountChart(chart);
      } catch {
        status.textContent = "The chart didn't load. Reload the page to try again.";
      }
    };
    if ("IntersectionObserver" in window) {
      const near = new IntersectionObserver(
        (entries) => {
          if (!entries.some((entry) => entry.isIntersecting)) return;
          near.disconnect();
          open();
        },
        { rootMargin: "900px 0px" },
      );
      near.observe(chart);
    } else open();
  }

  // The chart on paper: the scene follows the scroll, from the screen to the mat. Its styles read these
  // numbers (0 to 1) and fall back to the end of the scene, which is all that shows with less motion.
  const print = document.querySelector("[data-print]");
  const lessMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  // A phone on its side can't hold the whole stage.
  const tallEnough = window.matchMedia("(min-height: 540px)");
  if (print && "IntersectionObserver" in window) {
    const track = print.querySelector(".print-track");
    const stage = print.querySelector(".print-stage");
    const steps = [...print.querySelectorAll(".print-steps li")];
    let at = null;
    let frame = 0;
    let near = false;
    let last = 0;

    const part = (from, to) => Math.min(1, Math.max(0, (at - from) / (to - from)));
    const eased = (from, to) => {
      const x = part(from, to);
      return x * x * (3 - 2 * x);
    };
    const draw = () => {
      const sweep = part(0.15, 0.33);
      const foldX = eased(0.39, 0.48) - eased(0.67, 0.76);
      const foldY = eased(0.46, 0.55) - eased(0.61, 0.7);
      const folded = Math.max(foldX, foldY);
      const lift = eased(0.35, 0.44) - eased(0.55, 0.62) + 0.5 * (eased(0.6, 0.66) - eased(0.72, 0.79));
      const lay = eased(0.52, 0.62);
      const values = {
        reach: eased(0.03, 0.1),
        pick: 1 - part(0.03, 0.05),
        pointer: 1 - part(0.15, 0.18),
        press: part(0.105, 0.115) - part(0.15, 0.19),
        sweep,
        sweeping: Math.min(1, sweep * 30, (1 - sweep) * 30),
        window: 1 - eased(0.31, 0.38),
        "fold-x": foldX,
        "fold-y": foldY,
        "open-x": Math.max(0, Math.cos(Math.PI * foldY)),
        "open-y": Math.max(0, Math.cos(Math.PI * foldX)),
        "turn-x": Math.sin(Math.PI * foldX),
        "turn-y": Math.sin(Math.PI * foldY),
        lift,
        lay,
        scale: 1 + 0.04 * lay + 0.03 * lift + 0.3 * foldY,
        mat: eased(0.48, 0.6),
        creases: at > 0.6 ? 1 : 0,
        belt: eased(0.75, 0.82),
        m1: part(0.81, 0.87),
        m2: part(0.87, 0.93),
        m3: part(0.93, 0.97),
      };
      for (const [name, value] of Object.entries(values)) print.style.setProperty(`--${name}`, value.toFixed(4));
      stage.classList.toggle("is-folding", folded > 0);
      const now = at < 0.24 ? 0 : at < 0.44 ? 1 : at < 0.57 ? 2 : 3;
      steps.forEach((step, index) => step.classList.toggle("is-now", index === now));
    };

    // How far the scene should be. It begins while the stage still slides into place.
    const wanted = () => {
      const { top, height } = track.getBoundingClientRect();
      const lead = window.innerHeight * 0.3;
      return Math.min(1, Math.max(0, (parseFloat(getComputedStyle(stage).top) - top + lead) / (height - stage.offsetHeight + lead)));
    };
    // The scene glides after the scroll, so a mouse wheel's jumps don't show.
    const follow = (time) => {
      const goal = wanted();
      const passed = Math.min(100, time - (last || time - 16));
      last = time;
      at = at === null || Math.abs(goal - at) < 0.0004 ? goal : at + (goal - at) * (1 - Math.exp(-passed / 90));
      draw();
      frame = near && at !== goal ? requestAnimationFrame(follow) : 0;
      if (!frame) last = 0;
    };
    const wake = () => { if (near && !frame && print.classList.contains("is-live")) frame = requestAnimationFrame(follow); };
    const watch = new IntersectionObserver((entries) => {
      near = entries.at(-1).isIntersecting;
      if (!near) at = null;
      wake();
    }, { rootMargin: "300px 0px" });
    const setUp = () => {
      const live = !lessMotion.matches && tallEnough.matches;
      print.classList.toggle("is-live", live);
      if (live) { at = wanted(); draw(); return; }
      print.removeAttribute("style");
      stage.classList.remove("is-folding");
    };
    setUp();
    watch.observe(track);
    for (const query of [lessMotion, tallEnough]) query.addEventListener("change", setUp);
    window.addEventListener("scroll", wake, { passive: true });
    window.addEventListener("resize", wake);
  }

  // Ask across instructionals: each question button shows its own answer. Both answers are
  // in the HTML; this only swaps which one is hidden.
  const questions = [...document.querySelectorAll(".ask-q")];
  questions.forEach((question) => {
    question.addEventListener("click", () => {
      for (const other of questions) {
        const chosen = other === question;
        other.setAttribute("aria-pressed", String(chosen));
        document.getElementById(other.getAttribute("aria-controls")).hidden = !chosen;
      }
    });
  });

  // Quiz: picking an option marks the right answer and, if it wasn't the one picked, the
  // pick as well, and says which it was.
  const quiz = document.querySelector("[data-quiz]");
  if (quiz) {
    const options = [...quiz.querySelectorAll(".quiz-option")];
    const verdict = quiz.querySelector("[data-quiz-verdict]");
    options.forEach((option) => {
      option.addEventListener("click", () => {
        for (const other of options) {
          const right = "correct" in other.dataset;
          const picked = other === option;
          other.setAttribute("aria-pressed", String(picked));
          other.classList.toggle("is-right", right);
          other.classList.toggle("is-wrong", picked && !right);
          other.querySelector(".quiz-mark").textContent = right ? "Right answer" : picked ? "Your answer" : "";
        }
        const correct = "correct" in option.dataset;
        verdict.textContent = correct ? "Correct" : "Not quite";
        verdict.classList.toggle("is-correct", correct);
      });
    });
  }

  // Fade sections in as they scroll into view.
  const revealed = document.querySelectorAll(".reveal");
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.add("is-visible");
          observer.unobserve(entry.target);
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
    );
    revealed.forEach((el) => observer.observe(el));
  } else {
    revealed.forEach((el) => el.classList.add("is-visible"));
  }

  // Copy the "run from source" commands.
  document.querySelectorAll("[data-copy]").forEach((button) => {
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(button.dataset.copy);
        button.textContent = "Copied";
      } catch {
        button.textContent = "Select and copy";
      }
      setTimeout(() => (button.textContent = "Copy"), 1600);
    });
  });

  // Which download suits this computer. Windows gets the Microsoft Store, because Edge and Windows warn
  // people about the installer. Browsers can't reliably tell Apple Silicon from
  // Intel, so a Mac gets the Apple Silicon build (every Mac sold since 2021) and the Intel
  // card stays one click away.
  const detect = () => {
    const ua = navigator.userAgent;
    const platform = navigator.userAgentData?.platform || navigator.platform || "";
    if (/Win/i.test(platform) || /Windows/i.test(ua)) return { store: "windows", label: "Get it from Microsoft Store" };
    if (/Mac/i.test(platform) || /Macintosh/i.test(ua)) {
      if (/iPhone|iPad/i.test(ua) || navigator.maxTouchPoints > 1) return null;
      return { key: "mac-arm64", label: "Download for Mac" };
    }
    if (/Android|CrOS/i.test(ua)) return null;
    if (/Linux/i.test(platform) || /Linux/i.test(ua)) {
      return /Ubuntu|Debian/i.test(ua)
        ? { key: "linux-amd64.deb", label: "Download for Linux" }
        : { key: "linux-x86_64.AppImage", label: "Download for Linux" };
    }
    return null;
  };

  const primary = document.querySelector('[data-download="primary"]');
  const primaryLabel = document.querySelector("[data-download-label]");
  const cards = [...document.querySelectorAll("[data-asset]")];
  const mine = detect();
  for (const card of cards) card.href = DOWNLOADS + card.href.split("/").pop();

  const applyDetection = () => {
    if (!mine) {
      // Phones, tablets and unknown systems: send them to the list of downloads.
      primary.href = "#download";
      primaryLabel.textContent = "Download Rolla";
      return;
    }
    // A card's data-asset lists the file endings it accepts, the preferred first.
    const card = mine.store
      ? document.querySelector(`[data-store="${mine.store}"]`)
      : cards.find((c) => c.dataset.asset.split(" ")[0].startsWith(mine.key));
    card?.classList.add("is-recommended");
    if (card) primary.href = card.href;
    primaryLabel.textContent = mine.label;
  };
  applyDetection();

  // Point every download at the latest release. The page already names the one that was the latest
  // when it was published (scripts/site-release.mjs), for when GitHub doesn't answer.
  const formatSize = (bytes) => `${Math.round(bytes / 1024 / 1024)} MB`;
  fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: "application/vnd.github+json" } })
    .then((response) => (response.ok ? response.json() : Promise.reject(response.status)))
    .then((release) => {
      const version = String(release.tag_name || "").replace(/^v/, "");
      if (!version) return;
      for (const card of cards) {
        const asset = card.dataset.asset
          .split(" ")
          .map((ending) => release.assets.find((a) => a.name.endsWith(`-${ending}`)))
          .find(Boolean);
        if (!asset) continue;
        card.href = DOWNLOADS + asset.name;
        const size = card.querySelector("[data-size]");
        if (size) size.textContent = formatSize(asset.size);
        const ext = card.querySelector("[data-ext]");
        if (ext) ext.textContent = asset.name.slice(asset.name.lastIndexOf("."));
      }
      applyDetection();
      document.querySelectorAll("[data-version]").forEach((el) => (el.textContent = `Version ${version}`));
    })
    .catch(() => {});
})();
