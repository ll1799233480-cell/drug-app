// ============================================
// 药品信息查询 App - Main Application
// ============================================

const { createApp, ref, computed, watch, nextTick, onMounted } = Vue;


// --- Data Loading ---
const drugData = ref([]);
let fuseInstance = null;
let dataLoaded = false;

async function loadDrugData() {
  try {
    let data;
    if (typeof INLINE_DRUG_DATA !== "undefined" && INLINE_DRUG_DATA) {
      data = INLINE_DRUG_DATA;
    } else {
      const base = APP_CONFIG.basePath || "";
      const resp = await fetch(base + "data/drugs.json");
      data = await resp.json();
    }
    drugData.value = data;
    dataLoaded = true;

    // Initialize Fuse
    fuseInstance = new Fuse(data, {
      keys: [
        { name: "name", weight: 10 },
        { name: "genericName", weight: 8 },
        { name: "enName", weight: 5 },
        { name: "summary", weight: 6 },
        { name: "manufacturer", weight: 3 },
        { name: "category", weight: 4 },
        { name: "sections.prescribing_info.content.indications.body", weight: 5 },
        { name: "sections.prescribing_info.content.dosage.body", weight: 3 },
        { name: "sections.prescribing_info.content.adverse_reactions.body", weight: 3 },
        { name: "sections.prescribing_info.content.contraindications.body", weight: 4 },
        { name: "sections.faq.content.*.question", weight: 5 },
        { name: "sections.faq.content.*.answer", weight: 4 }
      ],
      threshold: 0.4,
      includeScore: true,
      minMatchCharLength: 1
    });
  } catch (e) {
    console.error("Failed to load drug data:", e);
  }
}

// --- Categories ---
function getCategories() {
  const cats = {};
  drugData.value.forEach(d => {
    if (!cats[d.category]) cats[d.category] = { count: 0, icon: getCategoryIcon(d.category) };
    cats[d.category].count++;
  });
  const result = Object.entries(cats).map(([name, info]) => ({
    name,
    count: info.count,
    icon: info.icon
  }));
  result.unshift({ name: "全部", count: drugData.value.length, icon: "📁" });
  return result;
}

function getCategoryIcon(category) {
  const iconMap = {
    "抗血小板药": "🩸",
    "心血管系统": "❤️",
    "质子泵抑制剂": "🔬",
    "消化系统": "🏥",
    "口服降糖药": "💉",
    "内分泌系统": "⚖️"
  };
  for (const [key, icon] of Object.entries(iconMap)) {
    if (category.includes(key)) return icon;
  }
  return "💊";
}

// --- App Component ---
const App = {
  setup() {
    // State
    const hasScroll = ref(false);
    const showSearch = ref(false);
    const searchQuery = ref("");
    const searchResults = ref([]);
    const searchInput = ref(null);
    const currentRoute = ref("home");
    const activeCategory = ref("全部");
    const activeSection = ref("");
    const currentDrugId = ref("");
    const toast = ref({ show: false, message: "", timer: null });

    // Computed
    const pageTitle = computed(() => {
      if (currentRoute.value === "home") return "药品信息查询";
      if (currentRoute.value === "detail" && currentDrug.value) {
        return currentDrug.value.name;
      }
      return "药品信息查询";
    });

    const filteredDrugs = computed(() => {
      if (activeCategory.value === "全部") return drugData.value;
      return drugData.value.filter(d => d.category === activeCategory.value);
    });

    const currentDrug = computed(() => {
      return drugData.value.find(d => d.id === currentDrugId.value) || null;
    });

    const currentSectionObj = computed(() => {
      if (!currentDrug.value || !activeSection.value) return null;
      return currentDrug.value.sections[activeSection.value] || null;
    });

    const categories = computed(() => getCategories());

    // Methods
    function toggleSearch() {
      showSearch.value = !showSearch.value;
      if (showSearch.value) {
        nextTick(() => {
          document.querySelector(".search-input")?.focus();
        });
      } else {
        searchQuery.value = "";
        searchResults.value = [];
      }
    }

    function clearSearch() {
      searchQuery.value = "";
      searchResults.value = [];
      nextTick(() => document.querySelector(".search-input")?.focus());
    }

    function doSearch() {
      if (!searchQuery.value.trim() || !fuseInstance) {
        searchResults.value = [];
        return;
      }
      const q = searchQuery.value.trim();
      const raw = fuseInstance.search(q);

      // Build detailed results with previews
      const results = [];
      raw.forEach(({ item, score }) => {
        const qLower = q.toLowerCase();

        // Try to match specific sections
        const matchedSections = [];
        for (const [secKey, sec] of Object.entries(item.sections)) {
          const secText = JSON.stringify(sec).toLowerCase();
          if (secText.includes(qLower)) {
            let preview = "";
            if (typeof sec.content === "object") {
              for (const block of Object.values(sec.content)) {
                const blockText = (block.body || block.answer || block.question || "").toLowerCase();
                const idx = blockText.indexOf(qLower);
                if (idx >= 0) {
                  const start = Math.max(0, idx - 20);
                  const end = Math.min(blockText.length, idx + q.length + 30);
                  let snippet = (block.body || block.answer || block.question || "").substring(start, end);
                  if (start > 0) snippet = "..." + snippet;
                  if (end < blockText.length) snippet = snippet + "...";
                  const escapedQ = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
                  preview = snippet.replace(new RegExp(escapedQ, "gi"), m => `<mark>${m}</mark>`);
                  break;
                }
              }
            } else {
              const strContent = String(sec.content || "");
              const idx = strContent.toLowerCase().indexOf(qLower);
              if (idx >= 0) {
                const start = Math.max(0, idx - 20);
                const end = Math.min(strContent.length, idx + q.length + 30);
                let snippet = strContent.substring(start, end);
                if (start > 0) snippet = "..." + snippet;
                if (end < strContent.length) snippet = snippet + "...";
                const escapedQ = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
                preview = snippet.replace(new RegExp(escapedQ, "gi"), m => `<mark>${m}</mark>`);
              }
            }
            matchedSections.push({
              drugId: item.id,
              drugName: item.name,
              section: secKey,
              sectionTitle: sec.title,
              preview: preview || `包含关键词"${q}"`
            });
          }
        }

        // Match drug name/summary
        if (matchedSections.length === 0) {
          let preview = item.summary || "";
          const idx = preview.toLowerCase().indexOf(qLower);
          if (idx >= 0) {
            const start = Math.max(0, idx - 20);
            const end = Math.min(preview.length, idx + q.length + 30);
            let snip = preview.substring(start, end);
            if (start > 0) snip = "..." + snip;
            if (end < preview.length) snip = snip + "...";
            const escapedQ = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            preview = snip.replace(new RegExp(escapedQ, "gi"), m => `<mark>${m}</mark>`);
          }
          matchedSections.push({
            drugId: item.id,
            drugName: item.name,
            section: "prescribing_info",
            sectionTitle: "药品信息",
            preview: preview || item.name
          });
        }

        results.push(...matchedSections);
      });

      // Deduplicate and limit
      const seen = new Set();
      searchResults.value = results.slice(0, 20).filter(r => {
        const key = r.drugId + r.section;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }

    function goToSearchResult(item) {
      showSearch.value = false;
      searchQuery.value = "";
      searchResults.value = [];
      viewDrug(item.drugId, item.section);
    }

    function filterByCategory(cat) {
      activeCategory.value = cat;
      window.scrollTo({ top: 0, behavior: "smooth" });
    }

    function viewDrug(drugId, section) {
      currentDrugId.value = drugId;
      currentRoute.value = "detail";
      const drug = drugData.value.find(d => d.id === drugId);
      if (drug) {
        const keys = Object.keys(drug.sections);
        activeSection.value = section && keys.includes(section) ? section : keys[0];
      }
      window.scrollTo({ top: 0, behavior: "instant" });
      document.body.style.overflow = "auto";
    }

    function goBack() {
      if (currentRoute.value === "detail") {
        currentRoute.value = "home";
        currentDrugId.value = "";
        activeSection.value = "";
        window.scrollTo({ top: 0, behavior: "instant" });
      } else if (showSearch.value) {
        showSearch.value = false;
        searchQuery.value = "";
        searchResults.value = [];
      }
    }

    function renderMarkdown(text) {
      if (!text) return "";
      
      // Escape HTML entities (but preserve existing <strong> from ** processing)
      let html = text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
      
      // Split into lines and process
      const lines = html.split("\n");
      const blocks = [];
      let i = 0;
      
      while (i < lines.length) {
        const line = lines[i].trim();
        
        // Empty line
        if (!line) { i++; continue; }
        
        // Table: detect pipe-separated rows
        if (line.startsWith("|") && line.endsWith("|") && line.length > 2) {
          const tableRows = [];
          // Collect all consecutive table rows (skip separator rows like |---|---|)
          while (i < lines.length) {
            const l = lines[i].trim();
            if (!l.startsWith("|")) break;
            // Skip separator rows (| --- | --- |)
            const cells = l.split("|").filter(c => c.trim());
            const isSeparator = cells.length > 0 && cells.every(c => /^[\s:-]+$/.test(c.trim()));
            if (!isSeparator) {
              tableRows.push(l);
            }
            i++;
          }
          // Build HTML table
          let tableHtml = "<table>";
          let isFirstRow = true;
          for (const row of tableRows) {
            const cells = row.split("|").filter(c => c.trim());
            const tag = isFirstRow ? "th" : "td";
            tableHtml += "<tr>" + cells.map(c => `<${tag}>${c.trim()}</${tag}>`).join("") + "</tr>";
            isFirstRow = false;
          }
          tableHtml += "</table>";
          blocks.push(tableHtml);
          continue;
        }
        
        // Ordered list
        if (/^\d+[\.\u3002]\s/.test(line)) {
          const listItems = [];
          while (i < lines.length) {
            const l = lines[i].trim();
            if (/^\d+[\.\u3002]\s/.test(l)) {
              listItems.push(`<li>${l.replace(/^\d+[\.\u3002]\s/, "")}</li>`);
              i++;
            } else break;
          }
          blocks.push("<ol>" + listItems.join("") + "</ol>");
          continue;
        }
        
        // Unordered list
        if (/^[-*\u2022]\s/.test(line)) {
          const listItems = [];
          while (i < lines.length) {
            const l = lines[i].trim();
            if (/^[-*\u2022]\s/.test(l)) {
              listItems.push(`<li>${l.replace(/^[-*\u2022]\s/, "")}</li>`);
              i++;
            } else break;
          }
          blocks.push("<ul>" + listItems.join("") + "</ul>");
          continue;
        }
        
        // Regular paragraph
        const paraLines = [];
        while (i < lines.length) {
          const l = lines[i].trim();
          if (!l) break;
          if (l.startsWith("|") || /^\d+[\.\u3002]\s/.test(l) || /^[-*\u2022]\s/.test(l)) break;
          paraLines.push(l);
          i++;
        }
        if (paraLines.length > 0) {
          blocks.push(`<p>${paraLines.join("<br>")}</p>`);
        }
      }
      
      return blocks.join("\n");
    }
        function scrollToTop() {
      window.scrollTo({ top: 0, behavior: "instant" });
    }

    // Scroll handler
    function onScroll() {
      hasScroll.value = window.scrollY > 5;
    }

    // Handle back button (browser/phone)
    function handlePopState() {
      if (currentRoute.value === "detail") {
        currentRoute.value = "home";
        currentDrugId.value = "";
        activeSection.value = "";
      } else if (showSearch.value) {
        showSearch.value = false;
        searchQuery.value = "";
        searchResults.value = [];
      }
    }

    onMounted(() => {
      loadDrugData();
      window.addEventListener("scroll", onScroll, { passive: true });
      window.addEventListener("popstate", handlePopState);
    });

    return {
      hasScroll,
      showSearch,
      searchQuery,
      searchResults,
      searchInput,
      currentRoute,
      activeCategory,
      activeSection,
      currentDrugId,
      toast,
      pageTitle,
      filteredDrugs,
      currentDrug,
      currentSectionObj,
      categories,
      toggleSearch,
      clearSearch,
      doSearch,
      goToSearchResult,
      filterByCategory,
      viewDrug,
      goBack,
      renderMarkdown,
      scrollToTop,
    };
  }
};

const app = createApp(App);
app.mount("#app");





