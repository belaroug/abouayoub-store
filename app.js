(() => {
  const OWNER = "belaroug";
  const REPO = "abouayoub-store";
  const RELEASES_API = `https://api.github.com/repos/${OWNER}/${REPO}/releases?per_page=100`;
  const CATALOG_API = `https://api.github.com/repos/${OWNER}/${REPO}/contents/apps.json?ref=main`;
  const CACHE_KEY = "abouayoub_store_downloads_cache_v1";
  const CACHE_TTL_MS = 2 * 60 * 1000;

  const DOWNLOAD_ICON_SVG = `
    <svg class="icon-sm" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3a1 1 0 0 1 1 1v9.59l3.3-3.3a1 1 0 1 1 1.4 1.42l-5 5a1 1 0 0 1-1.4 0l-5-5a1 1 0 0 1 1.4-1.42L11 13.59V4a1 1 0 0 1 1-1zm-7 15a1 1 0 0 1 1 1v1h12v-1a1 1 0 1 1 2 0v1a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-1a1 1 0 0 1 1-1z" fill="currentColor" />
    </svg>`;

  const els = {
    appsGrid: document.getElementById("appsGrid"),
    categoryChips: document.getElementById("categoryChips"),
    searchInput: document.getElementById("searchInput"),
    sortSelect: document.getElementById("sortSelect"),
    btnRefresh: document.getElementById("btnRefresh"),
    btnClearFilters: document.getElementById("btnClearFilters"),
    emptyState: document.getElementById("emptyState"),
    statusNotice: document.getElementById("statusNotice"),
    totalAppsCount: document.getElementById("totalAppsCount"),
    totalDownloadsCount: document.getElementById("totalDownloadsCount"),
    detailsDialog: document.getElementById("detailsDialog"),
    dialogIcon: document.getElementById("dialogIcon"),
    dialogAppName: document.getElementById("dialogAppName"),
    dialogCategory: document.getElementById("dialogCategory"),
    dialogDownloads: document.getElementById("dialogDownloads"),
    dialogVersion: document.getElementById("dialogVersion"),
    dialogSize: document.getElementById("dialogSize"),
    dialogDesc: document.getElementById("dialogDesc"),
    dialogPackageWrap: document.getElementById("dialogPackageWrap"),
    dialogPackage: document.getElementById("dialogPackage"),
    dialogDownloadBtn: document.getElementById("dialogDownloadBtn"),
    btnCloseDialog: document.getElementById("btnCloseDialog"),
    btnCloseDialogFooter: document.getElementById("btnCloseDialogFooter"),
  };

  let allApps = [];
  let activeCategory = "الكل";
  let downloadsLoaded = false;

  function formatDownloadLabel(count) {
    if (count === null || count === undefined || Number.isNaN(count)) {
      return "—";
    }
    const n = Number(count);
    const numStr = n.toLocaleString("en-US");
    if (n === 0) return "0 تحميل";
    if (n === 1) return "تحميل واحد";
    if (n === 2) return "تحميلان";
    if (n >= 3 && n <= 10) return `${numStr} تحميلات`;
    return `${numStr} تحميل`;
  }

  function formatSizeBytes(bytes) {
    if (!bytes || bytes <= 0) return "";
    const mb = bytes / (1024 * 1024);
    if (mb >= 1) return `${mb.toFixed(1)} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  function parseSizeToMb(sizeStr) {
    if (!sizeStr) return 0;
    const match = String(sizeStr).match(/([\d.]+)\s*(GB|MB|KB)/i);
    if (!match) return 0;
    const val = parseFloat(match[1]);
    const unit = match[2].toUpperCase();
    if (unit === "GB") return val * 1024;
    if (unit === "KB") return val / 1024;
    return val;
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function showSkeletons() {
    els.appsGrid.innerHTML = Array.from({ length: 6 })
      .map(() => `<div class="skeleton-card" aria-hidden="true"></div>`)
      .join("");
    els.emptyState.hidden = true;
  }

  function setNotice(message) {
    if (!message) {
      els.statusNotice.hidden = true;
      els.statusNotice.textContent = "";
      return;
    }
    els.statusNotice.textContent = message;
    els.statusNotice.hidden = false;
  }

  function getCachedReleases() {
    try {
      const raw = sessionStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (Date.now() - parsed.ts > CACHE_TTL_MS) return null;
      return parsed.releases;
    } catch {
      return null;
    }
  }

  function setCachedReleases(releases) {
    try {
      sessionStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), releases }));
    } catch {
      // Ignore storage quota errors
    }
  }

  async function fetchCatalog() {
    // Prefer local apps.json when served via GitHub Pages / HTTP server for zero API quota usage.
    try {
      const res = await fetch(`./apps.json?t=${Date.now()}`, { cache: "no-store" });
      if (res.ok) {
        return await res.json();
      }
    } catch {
      // Fallback below
    }
    const apiRes = await fetch(CATALOG_API, {
      headers: { Accept: "application/vnd.github.raw+json" },
      cache: "no-store",
    });
    if (!apiRes.ok) {
      throw new Error(`HTTP ${apiRes.status}`);
    }
    return await apiRes.json();
  }

  async function fetchReleases(forceRefresh) {
    if (!forceRefresh) {
      const cached = getCachedReleases();
      if (cached) return cached;
    }
    const res = await fetch(RELEASES_API, {
      headers: { Accept: "application/vnd.github+json" },
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    setCachedReleases(data);
    return data;
  }

  async function fetchDownloadsSnapshot() {
    const res = await fetch(`./downloads.json?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  }

  function buildReleaseLookup(releases) {
    const byUrl = new Map();
    const byTag = new Map();
    const byAssetName = new Map();
    let totalAllAssets = 0;

    for (const rel of releases) {
      if (rel.draft) continue;
      const assets = Array.isArray(rel.assets) ? rel.assets : [];
      for (const asset of assets) {
        if (!asset.name || !asset.name.toLowerCase().endsWith(".apk")) continue;
        const count = Number(asset.download_count || 0);
        const url = String(asset.browser_download_url || "").trim();
        if (url) {
          byUrl.set(url, count);
        }
        if (rel.tag_name) {
          byTag.set(rel.tag_name, (byTag.get(rel.tag_name) || 0) + count);
        }
        byAssetName.set(asset.name, count);
        totalAllAssets += count;
      }
    }
    return { byUrl, byTag, byAssetName, totalAllAssets };
  }

  function buildSnapshotLookup(snapshot) {
    const byUrl = new Map(Object.entries(snapshot.byUrl || {}));
    const byAssetName = new Map(Object.entries(snapshot.byAssetName || {}));
    const totalAllAssets = Number(snapshot.totalDownloads || 0);
    return { byUrl, byTag: new Map(), byAssetName, totalAllAssets };
  }

  function resolveIcon(app) {
    if (app.iconUrl && app.iconUrl.includes(`/${OWNER}/${REPO}/`)) {
      const file = app.iconUrl.split("/icons/")[1];
      if (file) return `./icons/${file}`;
    }
    return app.iconUrl || "./icons/store.png";
  }

  function renderCategories() {
    const counts = new Map();
    for (const app of allApps) {
      const cat = (app.category || "عام").trim();
      counts.set(cat, (counts.get(cat) || 0) + 1);
    }

    const categories = ["الكل", ...Array.from(counts.keys())];
    els.categoryChips.innerHTML = categories
      .map((cat) => {
        const count = cat === "الكل" ? allApps.length : counts.get(cat);
        const activeClass = cat === activeCategory ? "is-active" : "";
        return `<button type="button" class="chip-btn ${activeClass}" data-category="${escapeHtml(cat)}">${escapeHtml(cat)} (${count})</button>`;
      })
      .join("");

    els.categoryChips.querySelectorAll(".chip-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeCategory = btn.dataset.category;
        renderCategories();
        renderApps();
      });
    });
  }

  function getFilteredApps() {
    const query = els.searchInput.value.trim().toLowerCase();
    const list = allApps.filter((app) => {
      const cat = (app.category || "عام").trim();
      if (activeCategory !== "الكل" && cat !== activeCategory) return false;
      if (!query) return true;
      const haystack = `${app.name} ${app.description} ${app.category} ${app.packageName} ${app.id}`.toLowerCase();
      return haystack.includes(query);
    });

    const sortMode = els.sortSelect.value;
    if (sortMode === "downloads") {
      list.sort((a, b) => (b.downloadCount ?? -1) - (a.downloadCount ?? -1));
    } else if (sortMode === "name") {
      list.sort((a, b) => String(a.name).localeCompare(String(b.name), "ar"));
    } else if (sortMode === "size") {
      list.sort((a, b) => parseSizeToMb(b.size) - parseSizeToMb(a.size));
    }
    return list;
  }

  function renderApps() {
    const apps = getFilteredApps();
    if (apps.length === 0) {
      els.appsGrid.innerHTML = "";
      els.emptyState.hidden = false;
      return;
    }

    els.emptyState.hidden = true;
    els.appsGrid.innerHTML = apps
      .map((app) => {
        const iconSrc = resolveIcon(app);
        const count = app.downloadCount;
        const countLabel = formatDownloadLabel(count);
        const popularClass = count !== null && count >= 5 ? "is-popular" : "";
        const versionText = String(app.versionName || "1.0").replace(/^v/i, "");
        return `
          <article class="app-card">
            <div class="card-top">
              <img
                src="${escapeHtml(iconSrc)}"
                alt="أيقونة ${escapeHtml(app.name)}"
                class="app-icon"
                loading="lazy"
                onerror="this.onerror=null;this.src='icons/store.png';"
              />
              <div class="card-head-info">
                <h2 class="app-name">${escapeHtml(app.name)}</h2>
                <p class="app-category">${escapeHtml(app.category || "عام")}</p>
                <div class="badges-row">
                  <span class="download-badge ${popularClass}" title="عدد مرات التحميل: ${escapeHtml(countLabel)}" aria-label="عدد مرات التحميل: ${escapeHtml(countLabel)}">
                    ${DOWNLOAD_ICON_SVG}
                    <span>${escapeHtml(countLabel)}</span>
                  </span>
                  <span class="meta-pill" dir="ltr">v${escapeHtml(versionText)}</span>
                  ${app.size ? `<span class="meta-pill" dir="ltr">${escapeHtml(app.size)}</span>` : ""}
                </div>
              </div>
            </div>
            <p class="app-desc">${escapeHtml(app.description || "")}</p>
            <div class="card-actions">
              <a href="${escapeHtml(app.apkUrl)}" class="btn-download" rel="noopener noreferrer">
                ${DOWNLOAD_ICON_SVG}
                <span>تحميل APK</span>
              </a>
              <button type="button" class="btn-secondary" data-app-id="${escapeHtml(app.id)}">التفاصيل</button>
            </div>
          </article>`;
      })
      .join("");

    els.appsGrid.querySelectorAll("[data-app-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const app = allApps.find((a) => a.id === btn.dataset.appId);
        if (app) openDetails(app);
      });
    });
  }

  function openDetails(app) {
    els.dialogIcon.src = resolveIcon(app);
    els.dialogIcon.alt = `أيقونة ${app.name}`;
    els.dialogAppName.textContent = app.name;
    els.dialogCategory.textContent = app.category || "عام";
    els.dialogDownloads.textContent = formatDownloadLabel(app.downloadCount);
    els.dialogVersion.textContent = app.versionName || "—";
    els.dialogVersion.setAttribute("dir", "ltr");
    els.dialogSize.textContent = app.size || "—";
    els.dialogSize.setAttribute("dir", "ltr");
    els.dialogDesc.textContent = app.description || "لا يوجد وصف إضافي.";
    if (app.packageName) {
      els.dialogPackageWrap.hidden = false;
      els.dialogPackage.textContent = app.packageName;
    } else {
      els.dialogPackageWrap.hidden = true;
    }
    els.dialogDownloadBtn.href = app.apkUrl;
    els.detailsDialog.showModal();
  }

  async function loadStore(forceRefresh = false) {
    els.btnRefresh.classList.add("is-loading");
    setNotice("");
    if (allApps.length === 0) showSkeletons();

    try {
      const catalog = await fetchCatalog();
      let releases = [];
      let lookup = null;

      try {
        releases = await fetchReleases(forceRefresh);
        lookup = buildReleaseLookup(releases);
        downloadsLoaded = true;
      } catch {
        try {
          const snapshot = await fetchDownloadsSnapshot();
          lookup = buildSnapshotLookup(snapshot);
          downloadsLoaded = true;
        } catch {
          lookup = { byUrl: new Map(), byTag: new Map(), byAssetName: new Map(), totalAllAssets: 0 };
          downloadsLoaded = false;
          setNotice("تعذّر جلب عدّاد التحميلات المباشر من GitHub مؤقتاً. يمكنك المحاولة لاحقاً.");
        }
      }
      const knownUrls = new Set();
      const knownIds = new Set();

      allApps = catalog.map((item) => {
        const url = String(item.apkUrl || "").trim();
        if (url) knownUrls.add(url);
        const itemId = String(item.id || "").trim().toLowerCase();
        if (itemId) knownIds.add(itemId);
        let downloadCount = null;
        if (downloadsLoaded) {
          if (lookup.byUrl.has(url)) {
            downloadCount = lookup.byUrl.get(url);
          } else {
            const assetName = url.split("/").pop();
            if (assetName && lookup.byAssetName.has(assetName)) {
              downloadCount = lookup.byAssetName.get(assetName);
            } else {
              downloadCount = 0;
            }
          }
        }
        return { ...item, downloadCount };
      });

      // Also include any unlisted APK releases directly (skip older versions of apps already listed)
      for (const rel of releases) {
        if (rel.draft) continue;
        const asset = (rel.assets || []).find((a) => a.name && a.name.toLowerCase().endsWith(".apk"));
        if (!asset) continue;
        const url = String(asset.browser_download_url || "").trim();
        if (!url || knownUrls.has(url)) continue;
        const tag = String(rel.tag_name || "").toLowerCase();
        const prefix = tag.split("-v")[0];
        if (prefix && prefix !== "app" && knownIds.has(prefix)) continue;
        allApps.push({
          id: `release_${rel.tag_name}`,
          name: rel.name || rel.tag_name,
          packageName: "",
          versionName: rel.tag_name,
          size: formatSizeBytes(asset.size),
          category: "إصدار مباشر",
          description: rel.body || "تطبيق مضاف تلقائياً من إصدارات GitHub.",
          iconUrl: "./icons/store.png",
          apkUrl: url,
          downloadCount: Number(asset.download_count || 0),
        });
        knownUrls.add(url);
      }

      els.totalAppsCount.textContent = allApps.length.toLocaleString("en-US");
      if (downloadsLoaded) {
        const sumDisplayed = allApps.reduce((acc, a) => acc + (a.downloadCount || 0), 0);
        const total = Math.max(sumDisplayed, lookup.totalAllAssets);
        els.totalDownloadsCount.textContent = total.toLocaleString("en-US");
      } else {
        els.totalDownloadsCount.textContent = "—";
      }

      renderCategories();
      renderApps();
    } catch (err) {
      els.appsGrid.innerHTML = "";
      setNotice(`تعذّر تحميل بيانات المتجر: ${err.message}`);
    } finally {
      els.btnRefresh.classList.remove("is-loading");
    }
  }

  els.searchInput.addEventListener("input", renderApps);
  els.sortSelect.addEventListener("change", renderApps);
  els.btnRefresh.addEventListener("click", () => loadStore(true));
  els.btnClearFilters.addEventListener("click", () => {
    els.searchInput.value = "";
    activeCategory = "الكل";
    renderCategories();
    renderApps();
  });
  els.btnCloseDialog.addEventListener("click", () => els.detailsDialog.close());
  els.btnCloseDialogFooter.addEventListener("click", () => els.detailsDialog.close());
  els.detailsDialog.addEventListener("click", (e) => {
    if (e.target === els.detailsDialog) els.detailsDialog.close();
  });

  loadStore(false);
})();
