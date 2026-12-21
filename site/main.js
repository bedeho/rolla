// Rolla website: the playable flow chart, the question and quiz pickers, scroll reveal, copy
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

  // Map a move: choosing a state lights it and plays its clip in the player. The clip's
  // details are data attributes on the state's button, so the HTML is the only copy.
  const map = document.querySelector("[data-map]");
  if (map) {
    const stage = map.querySelector(".map-stage");
    const states = [...map.querySelectorAll(".state")];
    const player = map.querySelector(".player");
    const toggle = player.querySelector(".player-toggle");
    const progress = player.querySelector(".player-progress");
    const link = map.querySelector(".map-link");
    const field = (name) => player.querySelector(`[data-clip="${name}"]`);
    const sideBySide = window.matchMedia("(min-width: 901px)");
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let selected = states.find((state) => state.getAttribute("aria-pressed") === "true") || states[0];

    // The clip's clock. A clip plays once from where the state's moment starts and stops
    // at its end (brand rule: nothing loops except loading indicators).
    const clock = { at: 0, length: 1, playing: false, last: 0, frame: 0 };
    const stamp = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
    const paint = () => {
      const time = `${stamp(clock.at)} / ${stamp(clock.length)}`;
      if (field("time").textContent !== time) field("time").textContent = time;
      // Reduced motion: the bar steps once a second with the time instead of gliding.
      const shown = reducedMotion.matches ? Math.floor(clock.at) : clock.at;
      progress.style.transform = `scaleX(${shown / clock.length})`;
    };
    const tick = (now) => {
      // A frame's time can be just before the click that started the clock, so a step is
      // never negative; and it is capped, so a tab left in the background resumes where it
      // was instead of jumping.
      const step = Math.min(0.25, Math.max(0, (now - clock.last) / 1000));
      clock.at = Math.min(clock.length, clock.at + step);
      clock.last = now;
      paint();
      if (clock.at >= clock.length) setPlaying(false);
      else clock.frame = requestAnimationFrame(tick);
    };
    const setPlaying = (playing) => {
      cancelAnimationFrame(clock.frame);
      clock.playing = playing;
      player.classList.toggle("is-playing", playing);
      toggle.setAttribute("aria-label", playing ? "Pause" : "Play");
      if (!playing) return;
      clock.last = performance.now();
      clock.frame = requestAnimationFrame(tick);
    };
    toggle.addEventListener("click", () => {
      if (!clock.playing && clock.at >= clock.length) clock.at = 0;
      setPlaying(!clock.playing);
    });

    // On wide screens the player sits beside the chart, level with the chosen state, and a
    // dashed line joins the two. A state with nothing to its right is joined straight from
    // its right edge; any other leaves by its bottom edge and runs along the gap under its
    // row, so the line never crosses another card.
    const ABOVE = 20; // how far the player's top sits above the state's top
    const LANE = 30; // how far under a state the line runs: half the gap between rows
    let room = 0;
    const place = () => {
      const linked = sideBySide.matches;
      stage.classList.toggle("is-linked", linked);
      if (!linked) {
        stage.style.minHeight = "";
        return;
      }
      const box = stage.getBoundingClientRect();
      const cards = states.map((state) => state.getBoundingClientRect());
      const card = cards[states.indexOf(selected)];
      // Only the player's left edge and height are read: its travel is vertical, so both
      // hold while it is still moving.
      const panel = player.getBoundingClientRect();
      const top = card.top - box.top - ABOVE;
      player.style.setProperty("--player-y", `${top}px`);

      // Keep room for the player beside the lowest row. It only grows, so choosing a clip
      // with a longer title never moves the page.
      room = Math.max(room, Math.max(...cards.map((c) => c.top)) - box.top - ABOVE + panel.height);
      stage.style.minHeight = `${Math.ceil(room)}px`;

      const edge = panel.left - box.left;
      const middle = card.top + card.height / 2;
      const blocked = cards.some((c) => c.left >= card.right && c.top < middle && c.bottom > middle);
      let x = card.right - box.left;
      let y = middle - box.top;
      let path = `M${x} ${y}H${edge}`;
      if (blocked) {
        x = card.left + card.width / 2 - box.left;
        y = card.bottom - box.top;
        path = `M${x} ${y}V${Math.min(y + LANE, top + panel.height - 16)}H${edge}`;
      }
      link.querySelector("path").setAttribute("d", path);
      link.querySelector("circle").setAttribute("cx", x);
      link.querySelector("circle").setAttribute("cy", y);
    };

    const show = (state) => {
      selected = state;
      for (const other of states) other.setAttribute("aria-pressed", String(other === state));
      const clip = state.dataset;
      field("title").textContent = clip.clipTitle;
      field("src").textContent = clip.clipSrc;
      field("range").textContent = clip.clipRange;
      field("sub").textContent = clip.clipSub;
      field("state").textContent = state.querySelector(".state-title").textContent;
      const still = state.querySelector(".state-thumb img");
      if (still) player.querySelector(".player-still")?.setAttribute("src", still.getAttribute("src"));
      clock.at = Number(clip.clipAt);
      clock.length = Number(clip.clipLen);
      paint();
      place();
    };
    states.forEach((state) => {
      state.addEventListener("click", () => {
        show(state);
        // Reduced motion: picking a state doesn't start its clip; the play button still does.
        setPlaying(!reducedMotion.matches);
        if (!reducedMotion.matches) link.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 320, easing: "ease-out" });
      });
    });

    // Lay out now, again when the layout can have changed, and let the player glide only
    // after the first placement.
    let queued = 0;
    const relayout = () => {
      cancelAnimationFrame(queued);
      queued = requestAnimationFrame(() => {
        room = 0;
        place();
      });
    };
    show(selected);
    requestAnimationFrame(() => stage.classList.add("is-ready"));
    window.addEventListener("resize", relayout);
    window.addEventListener("load", relayout);
    document.fonts?.ready.then(relayout);

    // Start the default clip the first time the player is on screen.
    if ("IntersectionObserver" in window && !reducedMotion.matches) {
      const onScreen = new IntersectionObserver(
        (entries) => {
          if (!entries.some((entry) => entry.isIntersecting)) return;
          onScreen.disconnect();
          if (!clock.playing && clock.at < clock.length) setPlaying(true);
        },
        { threshold: 0.4 },
      );
      onScreen.observe(player);
    }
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
    // A card's data-asset lists the file endings it accepts, the preferred first (Macs get a .dmg;
    // releases up to 0.3.1 had a .pkg).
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
