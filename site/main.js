// Rolla website: feature tabs, scroll reveal, copy button, and download links that follow
// the latest GitHub release. Everything here is progressive: the page works without it.
(() => {
  const REPO = "bedeho/rolla";
  document.documentElement.classList.add("js");

  // Sticky nav gets a border once the page scrolls.
  const nav = document.querySelector(".nav");
  const onScroll = () => nav?.classList.toggle("is-scrolled", window.scrollY > 8);
  onScroll();
  window.addEventListener("scroll", onScroll, { passive: true });

  // Feature showcase: one feature open at a time, chosen by click or keyboard. Nothing
  // rotates by itself (brand rule: nothing loops except loading indicators).
  const showcase = document.querySelector("[data-showcase]");
  if (showcase) {
    const features = [...showcase.querySelectorAll(".feature")];
    const select = (index, focus) => {
      features.forEach((feature, i) => {
        const active = i === index;
        feature.classList.toggle("is-active", active);
        feature.querySelector(".feature-tab").setAttribute("aria-expanded", String(active));
      });
      if (focus) features[index].querySelector(".feature-tab").focus();
    };
    features.forEach((feature, i) => {
      const tab = feature.querySelector(".feature-tab");
      tab.addEventListener("click", () => select(i));
      tab.addEventListener("keydown", (event) => {
        const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
        if (!step) return;
        event.preventDefault();
        select((i + step + features.length) % features.length, true);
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
      return { key: "mac-arm64.pkg", label: "Download for Mac" };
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
    const card = cards.find((c) => c.dataset.asset === mine.key);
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
        const asset = release.assets.find((a) => a.name.endsWith(`-${card.dataset.asset}`) && !a.name.endsWith(".blockmap"));
        if (!asset) continue;
        card.href = asset.browser_download_url;
        const size = card.querySelector("[data-size]");
        if (size) size.textContent = formatSize(asset.size);
      }
      applyDetection();
      document.querySelectorAll("[data-version]").forEach((el) => (el.textContent = `Version ${version}`));
      const meta = document.querySelector("[data-download-meta]");
      if (meta) meta.firstChild.textContent = `Version ${version} · Mac, Windows and Linux · `;
    })
    .catch(() => {});
})();
