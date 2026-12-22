// Rolla website: the live flow chart, the question and quiz pickers, scroll reveal, copy
// button, and download links that follow the latest GitHub release. Everything here is
// progressive: the page works without it.
(() => {
  const REPO = "bedeho/rolla";
  document.documentElement.classList.add("js");

  // Sticky nav gets a border once the page scrolls.
  const nav = document.querySelector(".nav");
  const onScroll = () => nav?.classList.toggle("is-scrolled", window.scrollY > 8);
  onScroll();
  window.addEventListener("scroll", onScroll, { passive: true });

  // The phone app isn't in the stores yet: its buttons lead nowhere, so they don't jump to the top.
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

  // Which installer suits this computer. Browsers can't reliably tell Apple Silicon from
  // Intel, so a Mac gets the Apple Silicon build (every Mac sold since 2021) and the Intel
  // card stays one click away.
  const detect = () => {
    const ua = navigator.userAgent;
    const platform = navigator.userAgentData?.platform || navigator.platform || "";
    if (/Win/i.test(platform) || /Windows/i.test(ua)) return { key: "windows-x64-setup.exe", label: "Download for Windows" };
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

  const applyDetection = () => {
    if (!mine) {
      // Phones, tablets and unknown systems: send them to the list of downloads.
      primary.href = "#download";
      primaryLabel.textContent = "Download Rolla";
      return;
    }
    // A card's data-asset lists the file endings it accepts, the preferred first.
    const card = cards.find((c) => c.dataset.asset.split(" ")[0].startsWith(mine.key));
    card?.classList.add("is-recommended");
    if (card) primary.href = card.href;
    primaryLabel.textContent = mine.label;
  };
  applyDetection();

  // Point every download at the latest release, so the page doesn't need editing for
  // each version. If GitHub can't be reached, the links in the HTML still work.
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
        card.href = asset.browser_download_url;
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
