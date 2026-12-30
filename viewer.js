(function () {
  "use strict";

  // The destination is decoded only when a download button is clicked.
  // Base64 keeps the address out of visible markup; it is not encryption.
  const SHARE_PAGE_BASE64 = "aHR0cHM6Ly9wYW4ucXVhcmsuY24vcy81YjdiNGViYmVmZjA=";

  const FOLDER_ICON =
    '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
    '<path d="M3.1 7.6A2.3 2.3 0 0 1 5.4 5.3h4.1c.62 0 1.21.25 1.64.7l1.06 1.08h6.4a2.3 2.3 0 0 1 2.3 2.3v7.32a2.3 2.3 0 0 1-2.3 2.3H5.4a2.3 2.3 0 0 1-2.3-2.3V7.6Z" fill="currentColor"/>' +
    '<path d="M3.1 9.65h17.8v1.2H3.1z" fill="#FFFFFF" fill-opacity=".24"/>' +
    "</svg>";

  const EXTENSION_THEMES = {
    archive: new Set([
      "zip", "rar", "7z", "tar", "gz", "bz2", "xz", "rpf", "pak", "arc", "tgz"
    ]),
    document: new Set([
      "html", "htm", "txt", "md", "pdf", "doc", "docx", "rtf", "xml",
      "json", "csv", "log", "ini", "config", "pdb"
    ]),
    executable: new Set([
      "exe", "msi", "bat", "cmd", "apk", "dll", "asi", "elf", "sh", "app", "xvd"
    ]),
    image: new Set([
      "png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif", "tif", "tiff"
    ]),
    media: new Set([
      "mp3", "wav", "flac", "aac", "ogg", "m4a", "mp4", "mkv", "avi", "mov", "webm", "webp"
    ]),
    disk: new Set(["iso", "img", "bin", "vhd", "vhdx"]),
    data: new Set(["ttpf", "dat", "db", "sqlite", "yaml", "yml", "toml", "torrent"])
  };

  const byId = function (id) {
    return document.getElementById(id);
  };

  const elements = {
    directoryCard: byId("directoryCard"),
    statFiles: byId("statFiles"),
    statFolders: byId("statFolders"),
    statBytes: byId("statBytes"),
    backButton: byId("backButton"),
    breadcrumbsNav: byId("breadcrumbsNav"),
    breadcrumbs: byId("breadcrumbs"),
    searchInput: byId("searchInput"),
    listInfo: byId("listInfo"),
    tableWrap: byId("tableWrap"),
    directoryTable: byId("directoryTable"),
    directoryBody: byId("directoryBody"),
    emptyState: byId("emptyState"),
    emptyTitle: byId("emptyTitle"),
    emptyDesc: byId("emptyDesc"),
    emptyAction: byId("emptyAction"),
    listError: byId("listError"),
    snapshotTime: byId("snapshotTime"),
    liveRegion: byId("liveRegion")
  };

  const collator = new Intl.Collator("zh-CN", {
    numeric: true,
    sensitivity: "base"
  });
  const numberFormatter = new Intl.NumberFormat("zh-CN");

  let snapshot = null;
  const state = {
    currentFid: "",
    sortedEntries: [],
    parents: new Map(),
    folderNames: new Map()
  };

  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  function normalizeText(value) {
    return String(value).normalize("NFKC").toLocaleLowerCase("zh-CN");
  }

  function formatBytes(bytes) {
    const units = ["B", "KB", "MB", "GB", "TB", "PB"];
    if (!Number.isFinite(bytes) || bytes < 0) {
      return "—";
    }
    if (bytes < 1024) {
      return numberFormatter.format(bytes) + " B";
    }
    let value = bytes;
    let unitIndex = 0;
    while (value >= 1024 && unitIndex < units.length - 1) {
      value /= 1024;
      unitIndex += 1;
    }
    return numberFormatter.format(Math.round(value * 100) / 100) + " " + units[unitIndex];
  }

  function formatSnapshotTime(isoString) {
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) {
      return "未知时间";
    }
    const parts = new Intl.DateTimeFormat("zh-CN", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    }).formatToParts(date);
    const values = {};
    parts.forEach(function (part) {
      if (part.type !== "literal") {
        values[part.type] = part.value;
      }
    });
    return values.year + "-" + values.month + "-" + values.day + " " + values.hour + ":" + values.minute;
  }

  function getExtension(fileName) {
    const trimmed = fileName.trim().replace(/\.+$/, "");
    const dotIndex = trimmed.lastIndexOf(".");
    if (dotIndex <= 0 || dotIndex === trimmed.length - 1) {
      return "";
    }
    return trimmed.slice(dotIndex + 1).toLocaleLowerCase("en-US");
  }

  function getExtensionTheme(extension) {
    const themes = Object.keys(EXTENSION_THEMES);
    for (let i = 0; i < themes.length; i += 1) {
      if (EXTENSION_THEMES[themes[i]].has(extension)) {
        return themes[i];
      }
    }
    return "default";
  }

  function isValidSnapshot(candidate) {
    if (!candidate || typeof candidate !== "object" || candidate.schema !== 1) {
      return false;
    }
    if (typeof candidate.title !== "string" || !candidate.title.trim()) {
      return false;
    }
    if (typeof candidate.rootFid !== "string" || !candidate.rootFid) {
      return false;
    }
    if (typeof candidate.generatedAt !== "string" || Number.isNaN(Date.parse(candidate.generatedAt))) {
      return false;
    }
    const summary = candidate.summary;
    if (
      !summary ||
      !Number.isInteger(summary.files) ||
      !Number.isInteger(summary.folders) ||
      !Number.isInteger(summary.bytes) ||
      summary.files < 0 ||
      summary.folders < 0 ||
      summary.bytes < 0
    ) {
      return false;
    }
    const directories = candidate.directories;
    if (!directories || typeof directories !== "object" || Array.isArray(directories)) {
      return false;
    }
    return Array.isArray(directories[candidate.rootFid]);
  }

  function buildIndex() {
    const directories = snapshot.directories;
    const directoryKeys = Object.keys(directories);
    const parents = new Map();
    const folderNames = new Map([[snapshot.rootFid, snapshot.title]]);
    const seenItemFids = new Set();
    let files = 0;
    let folders = 0;
    let bytes = 0;

    directoryKeys.forEach(function (parentFid) {
      const entries = directories[parentFid];
      if (!Array.isArray(entries)) {
        throw new Error("Directory listing is not an array: " + parentFid);
      }
      entries.forEach(function (entry) {
        if (
          !entry ||
          typeof entry.name !== "string" ||
          !entry.name ||
          typeof entry.fid !== "string" ||
          !entry.fid ||
          typeof entry.dir !== "boolean" ||
          !Number.isSafeInteger(entry.size) ||
          entry.size < 0
        ) {
          throw new Error("Invalid directory entry in " + parentFid);
        }
        if (seenItemFids.has(entry.fid)) {
          throw new Error("Duplicate entry fid: " + entry.fid);
        }
        seenItemFids.add(entry.fid);

        if (entry.dir) {
          if (entry.size !== 0) {
            throw new Error("Folder entry has a non-zero size: " + entry.fid);
          }
          if (
            entry.fid === snapshot.rootFid ||
            parents.has(entry.fid) ||
            !hasOwn(directories, entry.fid)
          ) {
            throw new Error("Invalid folder relationship: " + entry.fid);
          }
          parents.set(entry.fid, parentFid);
          folderNames.set(entry.fid, entry.name);
          folders += 1;
        } else {
          files += 1;
          bytes += entry.size;
        }
      });
    });

    if (parents.size !== directoryKeys.length - 1) {
      throw new Error("Folder tree is incomplete or contains extra directory keys");
    }
    if (
      files !== snapshot.summary.files ||
      folders !== snapshot.summary.folders ||
      bytes !== snapshot.summary.bytes
    ) {
      throw new Error("Snapshot summary does not match its directory listings");
    }

    state.parents = parents;
    state.folderNames = folderNames;
  }

  function populateStaticDetails() {
    const summary = snapshot.summary;
    elements.statFiles.textContent = numberFormatter.format(summary.files);
    elements.statFiles.title = numberFormatter.format(summary.files) + " 个文件";
    elements.statFolders.textContent = numberFormatter.format(summary.folders);
    elements.statFolders.title = numberFormatter.format(summary.folders) + " 个文件夹";
    elements.statBytes.textContent = formatBytes(summary.bytes);
    elements.statBytes.title = numberFormatter.format(summary.bytes) + " 字节";

    elements.snapshotTime.dateTime = snapshot.generatedAt;
    elements.snapshotTime.title = snapshot.generatedAt;
    elements.snapshotTime.textContent = formatSnapshotTime(snapshot.generatedAt) + "（本地时间）";
  }

  function sortEntries(entries) {
    return entries.slice().sort(function (left, right) {
      const folderOrder = Number(right.dir) - Number(left.dir);
      if (folderOrder !== 0) {
        return folderOrder;
      }
      return collator.compare(left.name, right.name);
    });
  }

  function readFolderFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const folderFid = params.get("folder");
    if (folderFid && hasOwn(snapshot.directories, folderFid)) {
      return folderFid;
    }
    return null;
  }

  function writeFolderToUrl(folderFid, mode) {
    const url = new URL(window.location.href);
    if (folderFid === snapshot.rootFid) {
      url.searchParams.delete("folder");
    } else {
      url.searchParams.set("folder", folderFid);
    }
    const method = mode === "push" ? "pushState" : "replaceState";
    window.history[method]({ folder: folderFid }, "", url.toString());
  }

  function renderBreadcrumbs() {
    const trail = [];
    const seen = new Set();
    let cursor = state.currentFid;

    while (cursor !== snapshot.rootFid) {
      if (!cursor || seen.has(cursor)) {
        trail.length = 0;
        break;
      }
      seen.add(cursor);
      const parentFid = state.parents.get(cursor);
      const folderName = state.folderNames.get(cursor);
      if (!parentFid || typeof folderName !== "string") {
        trail.length = 0;
        break;
      }
      trail.push({ fid: cursor, name: folderName });
      cursor = parentFid;
    }
    trail.push({ fid: snapshot.rootFid, name: snapshot.title });
    trail.reverse();

    const fragment = document.createDocumentFragment();
    trail.forEach(function (node, index) {
      const item = document.createElement("li");
      item.className = "crumb-item";

      if (index > 0) {
        const separator = document.createElement("span");
        separator.className = "crumb-sep";
        separator.setAttribute("aria-hidden", "true");
        separator.textContent = "›";
        item.appendChild(separator);
      }

      if (index === trail.length - 1) {
        const current = document.createElement("span");
        current.className = "crumb-current";
        current.setAttribute("aria-current", "page");
        current.textContent = node.name;
        current.title = node.name;
        item.appendChild(current);
      } else {
        const link = document.createElement("button");
        link.type = "button";
        link.className = "crumb-link";
        link.dataset.crumbFid = node.fid;
        link.textContent = node.name;
        link.title = "前往：" + node.name;
        item.appendChild(link);
      }

      fragment.appendChild(item);
    });

    elements.breadcrumbs.replaceChildren(fragment);
    window.requestAnimationFrame(function () {
      elements.breadcrumbsNav.scrollLeft = elements.breadcrumbsNav.scrollWidth;
    });
  }

  function createFileBadge(fileName) {
    const extension = getExtension(fileName);
    const theme = getExtensionTheme(extension);
    const label = extension ? extension.slice(0, 4).toLocaleUpperCase("en-US") : "FILE";
    const badge = document.createElement("span");
    badge.className = "item-icon file-badge file-badge--" + theme;
    badge.setAttribute("aria-hidden", "true");
    const labelNode = document.createElement("span");
    labelNode.className = "file-badge-label";
    labelNode.textContent = label;
    badge.appendChild(labelNode);
    return badge;
  }

  function createRow(entry) {
    const row = document.createElement("tr");

    const nameCell = document.createElement("td");
    const nameBox = document.createElement("div");
    nameBox.className = "item-name";

    let icon;
    if (entry.dir) {
      icon = document.createElement("span");
      icon.className = "item-icon folder-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.innerHTML = FOLDER_ICON;
    } else {
      icon = createFileBadge(entry.name);
    }

    const nameText = document.createElement("span");
    nameText.className = "item-name-text";
    nameText.textContent = entry.name;
    nameText.title = entry.name;
    nameBox.appendChild(icon);
    nameBox.appendChild(nameText);
    nameCell.appendChild(nameBox);

    const sizeCell = document.createElement("td");
    sizeCell.className = "size-cell" + (entry.dir ? " folder-size" : "");
    sizeCell.textContent = entry.dir ? "—" : formatBytes(entry.size);
    sizeCell.title = entry.dir ? "文件夹不适用" : numberFormatter.format(entry.size) + " 字节";

    const actionCell = document.createElement("td");
    actionCell.className = "action-cell";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "action-btn";
    button.dataset.action = entry.dir ? "open" : "download";
    button.dataset.fid = entry.fid;
    button.textContent = entry.dir ? "打开" : "下载";
    button.setAttribute(
      "aria-label",
      entry.dir
        ? "打开文件夹：" + entry.name
        : "下载：" + entry.name + "（在新标签页打开原始分享的当前目录）"
    );
    actionCell.appendChild(button);

    row.appendChild(nameCell);
    row.appendChild(sizeCell);
    row.appendChild(actionCell);
    return row;
  }

  function renderListInfo(visibleCount, totalCount, rawQuery) {
    if (totalCount === 0) {
      elements.listInfo.textContent = "当前文件夹为空";
      return;
    }
    if (rawQuery) {
      elements.listInfo.textContent =
        "找到 " + numberFormatter.format(visibleCount) + " 项（当前文件夹共 " +
        numberFormatter.format(totalCount) + " 项）";
      return;
    }
    const folderCount = state.sortedEntries.filter(function (entry) {
      return entry.dir;
    }).length;
    const fileCount = totalCount - folderCount;
    elements.listInfo.textContent =
      "当前文件夹共 " + numberFormatter.format(totalCount) + " 项 · " +
      numberFormatter.format(folderCount) + " 个文件夹，" +
      numberFormatter.format(fileCount) + " 个文件";
  }

  function showEmptyState(kind, rawQuery) {
    elements.emptyState.hidden = false;

    if (kind === "folder") {
      elements.emptyTitle.textContent = "这个文件夹还是空的";
      elements.emptyDesc.textContent = "这里暂时没有可浏览的文件或子文件夹。";
      const parentFid = state.parents.get(state.currentFid);
      if (parentFid) {
        elements.emptyDesc.textContent = "这里暂时没有可浏览的文件或子文件夹，可以返回上级继续查看。";
        elements.emptyAction.hidden = false;
        elements.emptyAction.textContent = "返回上级";
        elements.emptyAction.dataset.emptyAction = "back";
      } else {
        elements.emptyAction.hidden = true;
        delete elements.emptyAction.dataset.emptyAction;
      }
      return;
    }

    elements.emptyTitle.textContent = "没有找到匹配的内容";
    elements.emptyDesc.textContent =
      "当前文件夹中没有名称包含“" + rawQuery + "”的文件或文件夹，换个关键词试试。";
    elements.emptyAction.hidden = false;
    elements.emptyAction.textContent = "清除搜索";
    elements.emptyAction.dataset.emptyAction = "clear-search";
  }

  function renderCurrentList() {
    const rawQuery = elements.searchInput.value.trim();
    const normalizedQuery = normalizeText(rawQuery);
    const allEntries = state.sortedEntries;
    const visibleEntries = normalizedQuery
      ? allEntries.filter(function (entry) {
          return normalizeText(entry.name).includes(normalizedQuery);
        })
      : allEntries;

    renderListInfo(visibleEntries.length, allEntries.length, rawQuery);

    if (visibleEntries.length === 0) {
      elements.tableWrap.hidden = true;
      showEmptyState(allEntries.length === 0 ? "folder" : "search", rawQuery);
      return;
    }

    elements.emptyState.hidden = true;
    elements.listError.hidden = true;
    elements.tableWrap.hidden = false;
    const fragment = document.createDocumentFragment();
    visibleEntries.forEach(function (entry) {
      fragment.appendChild(createRow(entry));
    });
    elements.directoryBody.replaceChildren(fragment);
  }

  function render() {
    const entries = snapshot.directories[state.currentFid] || [];
    state.sortedEntries = sortEntries(entries);
    renderBreadcrumbs();
    const parentFid = state.parents.get(state.currentFid);
    elements.backButton.disabled = !parentFid;
    renderCurrentList();
  }

  function navigate(folderFid, options) {
    const settings = options || {};
    if (!hasOwn(snapshot.directories, folderFid)) {
      return;
    }
    state.currentFid = folderFid;
    elements.searchInput.value = "";
    if (settings.mode === "push") {
      writeFolderToUrl(folderFid, "push");
    } else if (settings.mode === "replace") {
      writeFolderToUrl(folderFid, "replace");
    }
    render();
    if (settings.focus) {
      elements.directoryCard.focus({ preventScroll: true });
    }
  }

  function openOriginalShare(folderFid) {
    let target;
    try {
      target = window.atob(SHARE_PAGE_BASE64) + "#/list/share/" + encodeURIComponent(folderFid);
    } catch (error) {
      elements.liveRegion.textContent = "暂时无法生成跳转地址，请稍后重试。";
      return;
    }
    const launcher = document.createElement("a");
    launcher.href = target;
    launcher.target = "_blank";
    launcher.rel = "noopener noreferrer";
    launcher.hidden = true;
    launcher.textContent = "打开原始分享页面";
    document.body.appendChild(launcher);
    launcher.click();
    launcher.remove();
  }

  function handleRowAction(event) {
    const target = event.target instanceof Element ? event.target.closest("button[data-action]") : null;
    if (!target || !elements.directoryBody.contains(target)) {
      return;
    }
    const action = target.dataset.action;
    const entryFid = target.dataset.fid;
    if (action === "open") {
      const entry = state.sortedEntries.find(function (item) {
        return item.dir && item.fid === entryFid;
      });
      if (entry) {
        navigate(entry.fid, { mode: "push", focus: true });
      }
      return;
    }
    if (action === "download") {
      openOriginalShare(state.currentFid);
    }
  }

  function handleBreadcrumbClick(event) {
    const target = event.target instanceof Element ? event.target.closest("button[data-crumb-fid]") : null;
    if (!target) {
      return;
    }
    navigate(target.dataset.crumbFid, { mode: "push", focus: true });
  }

  function handleEmptyAction() {
    if (elements.emptyAction.dataset.emptyAction === "back") {
      const parentFid = state.parents.get(state.currentFid);
      if (parentFid) {
        navigate(parentFid, { mode: "push", focus: true });
      }
      return;
    }
    if (elements.emptyAction.dataset.emptyAction === "clear-search") {
      elements.searchInput.value = "";
      renderCurrentList();
      elements.searchInput.focus();
    }
  }

  function handlePopState() {
    const folderFid = readFolderFromUrl() || snapshot.rootFid;
    if (folderFid === state.currentFid) {
      return;
    }
    state.currentFid = folderFid;
    elements.searchInput.value = "";
    render();
  }

  function bindEvents() {
    elements.backButton.addEventListener("click", function () {
      const parentFid = state.parents.get(state.currentFid);
      if (parentFid) {
        navigate(parentFid, { mode: "push", focus: true });
      }
    });
    elements.searchInput.addEventListener("input", renderCurrentList);
    elements.searchInput.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && elements.searchInput.value) {
        elements.searchInput.value = "";
        renderCurrentList();
      }
    });
    elements.breadcrumbsNav.addEventListener("click", handleBreadcrumbClick);
    elements.directoryBody.addEventListener("click", handleRowAction);
    elements.emptyAction.addEventListener("click", handleEmptyAction);
    window.addEventListener("popstate", handlePopState);
  }

  function showFatalState() {
    elements.statFiles.textContent = "—";
    elements.statFolders.textContent = "—";
    elements.statBytes.textContent = "—";
    elements.statFiles.title = "目录数据不可用";
    elements.statFolders.title = "目录数据不可用";
    elements.statBytes.title = "目录数据不可用";
    elements.backButton.disabled = true;
    elements.searchInput.disabled = true;
    elements.listInfo.textContent = "目录暂不可用";
    elements.breadcrumbs.replaceChildren();
    elements.tableWrap.hidden = true;
    elements.emptyState.hidden = true;
    elements.listError.hidden = false;
    elements.listError.textContent = "目录数据加载失败，请刷新页面后重试。";
    elements.snapshotTime.textContent = "—";
  }

  function boot() {
    try {
      if (!isValidSnapshot(window.DIRECTORY_DATA)) {
        throw new Error("Missing or invalid static directory snapshot");
      }
      snapshot = window.DIRECTORY_DATA;
      buildIndex();
      populateStaticDetails();
      bindEvents();
      const initialFid = readFolderFromUrl() || snapshot.rootFid;
      navigate(initialFid, { mode: "replace" });
    } catch (error) {
      console.error("Directory viewer failed to initialize:", error);
      showFatalState();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})();
