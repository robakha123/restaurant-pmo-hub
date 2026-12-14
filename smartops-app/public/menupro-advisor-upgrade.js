(function () {
  "use strict";

  var DEBOUNCE_MS = 120;
  var debounceTimer = null;
  var lastComputeSig = "";
  var cachedInsights = null;

  function isAr() {
    if (typeof lang !== "undefined") return lang === "ar";
    var htmlLang = (document.documentElement.getAttribute("lang") || "").toLowerCase();
    return htmlLang ? htmlLang.startsWith("ar") : true;
  }

  function t(arText, enText) {
    return isAr() ? arText : enText;
  }

  function getCurrency() {
    if (typeof CFG !== "undefined" && CFG && CFG.currency) return CFG.currency;
    if (window.APP_CONFIG && window.APP_CONFIG.currency) return window.APP_CONFIG.currency;
    return "JOD";
  }

  function getBrandContact() {
    var brand = (window.APP_CONFIG && window.APP_CONFIG.brand) || {};
    return {
      name: brand.name
        ? (isAr() ? brand.name.ar : brand.name.en) || brand.name
        : t("منيو برو", "Menu Pro"),
      whatsapp: (brand.whatsapp || "").replace(/[^\d]/g, ""),
      email: brand.email || ""
    };
  }

  function extractDishesData() {
    var list = [];
    if (Array.isArray(window.R) && window.R.length) {
      list = window.R.map(function (item, idx) {
        var price = Number(item.price ?? item.sellPrice ?? item.salePrice ?? 0) || 0;
        var cost = Number(item.cost ?? item.foodCost ?? item.totalCost ?? 0) || 0;
        var profit = item.profit != null ? Number(item.profit) : price - cost;
        var marginPct = price > 0 ? ((price - cost) / price) * 100 : 0;
        var costPct = price > 0 ? (cost / price) * 100 : 0;
        var stDish = typeof st !== "undefined" && Array.isArray(st.dishes) ? st.dishes[idx] : null;
        var groupName = item.group || (stDish && stDish.group) || "__default__";
        if (groupName === "__default__") groupName = t("عام", "General");

        return {
          name: item.name || (stDish && stDish.name) || t("طبق ", "Dish ") + (idx + 1),
          group: groupName,
          price: price,
          cost: cost,
          profit: profit,
          costPct: costPct,
          marginPct: marginPct
        };
      });
    } else if (typeof st !== "undefined" && Array.isArray(st.dishes) && st.dishes.length) {
      list = st.dishes.map(function (d, idx) {
        var price = Number(d.price ?? d.sellPrice ?? 0) || 0;
        var cost = Number(d.cost ?? d.totalCost ?? 0) || 0;
        var profit = price - cost;
        var costPct = price > 0 ? (cost / price) * 100 : 0;
        var marginPct = price > 0 ? ((price - cost) / price) * 100 : 0;
        var groupName = d.group && d.group !== "__default__" ? d.group : t("عام", "General");

        return {
          name: d.name || t("طبق ", "Dish ") + (idx + 1),
          group: groupName,
          price: price,
          cost: cost,
          profit: profit,
          costPct: costPct,
          marginPct: marginPct
        };
      });
    }
    return list;
  }

  function computeInsights(dishes) {
    var sig = JSON.stringify(
      dishes.map(function (d) {
        return [d.name, d.group, d.price, d.cost];
      })
    );
    if (sig === lastComputeSig && cachedInsights) {
      return cachedInsights;
    }

    var count = dishes.length;
    var totalPrice = 0;
    var totalCost = 0;
    var totalProfit = 0;
    var highCostItems = [];
    var topProfitItem = null;
    var lowestMarginItem = null;

    dishes.forEach(function (d) {
      totalPrice += d.price;
      totalCost += d.cost;
      totalProfit += d.profit;

      if (d.price > 0 && d.costPct >= 35) {
        highCostItems.push(d);
      }
      if (!topProfitItem || d.profit > topProfitItem.profit) {
        topProfitItem = d;
      }
      if (d.price > 0 && (!lowestMarginItem || d.marginPct < lowestMarginItem.marginPct)) {
        lowestMarginItem = d;
      }
    });

    var avgCostPct = totalPrice > 0 ? (totalCost / totalPrice) * 100 : 0;
    var avgMarginPct = totalPrice > 0 ? (totalProfit / totalPrice) * 100 : 0;

    var healthStatus = {
      label: t("جيد ومستقر", "Healthy"),
      tone: "ok",
      plainNote: t(
        "متوسط التكلفة ضمن الحدود المقبولة لمعظم الأصناف، راجع الأصناف المرتفعة لزيادة الربح.",
        "Average cost is within a reasonable range; review high-cost dishes to boost profit."
      )
    };

    if (count === 0) {
      healthStatus = {
        label: t("جاهز للعرض والمراجعة", "Ready for Review"),
        tone: "neutral",
        plainNote: t(
          "لوحة واضحة للمدير والموظف لمتابعة التكاليف والربحية وطلب الاستشارات بسهولة.",
          "Clear overview for managers and staff to track costs, profitability, and request advisory."
        )
      };
    } else if (avgCostPct > 38) {
      healthStatus = {
        label: t("يحتاج ضبط تكلفة سريع", "Cost Needs Attention"),
        tone: "warn",
        plainNote: t(
          "متوسط نسبة التكلفة مرتفع؛ يُنصح بمراجعة أسعار الموردين أو تعديل أسعار البيع للأطباق الأكثر تكلفة.",
          "Average food cost is elevated; review supplier costs or adjust prices on high-cost items."
        )
      };
    }

    var adviceList = [];
    if (count > 0) {
      if (highCostItems.length > 0) {
        adviceList.push({
          title: t("أطباق تستنزف التكلفة (35% فأكثر)", "High-Cost Dishes (35%+)"),
          detail: t(
            "يوجد " +
              highCostItems.length +
              " طبق/أطباق تكلفتها مرتفعة مقارنة بسعر البيع، مثل: " +
              highCostItems
                .slice(0, 3)
                .map(function (x) {
                  return x.name + " (" + x.costPct.toFixed(1) + "%)";
                })
                .join("، ") +
              ". راجع وزن الحصة أو سعر المورد أو ارفع السعر تدريجياً.",
            highCostItems.length +
              " dish(es) have high cost ratio, e.g.: " +
              highCostItems
                .slice(0, 3)
                .map(function (x) {
                  return x.name + " (" + x.costPct.toFixed(1) + "%)";
                })
                .join(", ") +
              ". Check portion weight, supplier rate, or gradual price adjustment."
          )
        });
      }
      if (topProfitItem) {
        adviceList.push({
          title: t("أعلى طبق مساهمة في الربح", "Top Profit Contributor"),
          detail: t(
            "«" +
              topProfitItem.name +
              "» يحقق أعلى هامش ربح نقدي (" +
              topProfitItem.profit.toFixed(2) +
              " " +
              getCurrency() +
              "). اجعله بارزاً في المنيو ودرب فريق الصالة على ترشيحه للزبائن.",
            "“" +
              topProfitItem.name +
              "” delivers the highest cash margin (" +
              topProfitItem.profit.toFixed(2) +
              " " +
              getCurrency() +
              "). Highlight it on the menu and train staff to recommend it."
          )
        });
      }
      if (lowestMarginItem && lowestMarginItem.price > 0) {
        adviceList.push({
          title: t("طبق بحاجة لمراجعة تسعير أو وصفة", "Item to Review Pricing/Recipe"),
          detail: t(
            "«" +
              lowestMarginItem.name +
              "» يملك أقل هامش ربح نسبي (" +
              lowestMarginItem.marginPct.toFixed(1) +
              "%). تأكد من مطابقة الوصفة الفعلية في المطبخ للمعيار المعتمد.",
            "“" +
              lowestMarginItem.name +
              "” has the lowest margin percentage (" +
              lowestMarginItem.marginPct.toFixed(1) +
              "%). Verify actual kitchen prep matches standard specs."
          )
        });
      }
    } else {
      adviceList.push({
        title: t("كيف يستفيد المدير والموظف من هذه الشاشة؟", "How Managers & Staff Use This"),
        detail: t(
          "المدير يتابع نسب التكلفة والربح لاتخاذ قرار التسعير، والموظف/الشيف يلتزم بمعايير التكلفة والحصص لكل طبق بوضوح.",
          "Managers track cost and margin to price smartly, while staff/chefs follow clear cost and portion standards."
        )
      });
      adviceList.push({
        title: t("استشارات تحسين الأداء والمنيو", "Menu & Performance Advisory"),
        detail: t(
          "يمكنك طلب استشارة مباشرة لترتيب قائمة الأصناف، ضبط نسب الهدر والتكلفة، أو تجهيز تقارير التشغيل للمطعم.",
          "Request a direct consultation to organize menu items, control waste and cost ratios, or prepare operational reports."
        )
      });
    }

    lastComputeSig = sig;
    cachedInsights = {
      count: count,
      avgCostPct: avgCostPct,
      avgMarginPct: avgMarginPct,
      totalProfit: totalProfit,
      highCostCount: highCostItems.length,
      healthStatus: healthStatus,
      adviceList: adviceList
    };
    return cachedInsights;
  }

  function injectStylesOnce() {
    if (document.getElementById("menupro-advisor-styles")) return;
    var style = document.createElement("style");
    style.id = "menupro-advisor-styles";
    style.textContent = [
      ".mp-exec-board{margin:16px auto;max-width:1100px;padding:16px;border-radius:14px;border:1px solid rgba(120,120,140,.25);background:rgba(255,255,255,.92);color:#111827;box-sizing:border-box}",
      ".mp-board-head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-bottom:12px}",
      ".mp-board-title{margin:0;font-size:1.05rem;font-weight:700}",
      ".mp-badge{padding:4px 10px;border-radius:999px;font-size:.8rem;font-weight:600}",
      ".mp-badge.ok{background:rgba(22,163,74,.15);color:#15803d}",
      ".mp-badge.warn{background:rgba(217,119,6,.16);color:#b45309}",
      ".mp-badge.neutral{background:rgba(100,116,139,.16);color:#334155}",
      ".mp-kpi-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin-bottom:12px}",
      ".mp-kpi{padding:12px;border-radius:10px;border:1px solid rgba(120,120,140,.2);background:rgba(120,120,140,.06)}",
      ".mp-kpi-lbl{display:block;font-size:.78rem;opacity:.8;margin-bottom:4px}",
      ".mp-kpi-val{display:block;font-size:1.15rem;font-weight:700}",
      ".mp-kpi-sub{display:block;font-size:.74rem;opacity:.75;margin-top:3px}",
      ".mp-consult-box{margin-top:14px;padding:14px;border-radius:12px;border:1px dashed rgba(120,120,140,.4);background:rgba(120,120,140,.03)}",
      ".mp-adv-item{padding:10px 12px;border-radius:8px;background:rgba(120,120,140,.07);margin-bottom:8px}",
      ".mp-adv-item strong{display:block;font-size:.9rem;margin-bottom:3px}",
      ".mp-adv-item p{margin:0;font-size:.84rem;opacity:.92;line-height:1.45}",
      ".mp-cta-row{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}",
      ".mp-btn{cursor:pointer;border:none;border-radius:8px;padding:8px 14px;font-weight:600;font-size:.85rem;display:inline-flex;align-items:center;gap:6px}",
      ".mp-btn.primary{background:#7f1d1d;color:#fff}",
      ".mp-btn.ghost{background:#fff;border:1px solid rgba(120,120,140,.4);color:#111827}"
    ].join("\n");
    document.head.appendChild(style);
  }

  function buildSummaryText(ins, dishes) {
    var cur = getCurrency();
    var lines = [
      t("ملخص تحليل المنيو — منيو برو", "Menu Pro Analysis Summary"),
      t("عدد الأطباق: ", "Dishes count: ") + ins.count,
      t("متوسط نسبة التكلفة: ", "Avg Food Cost: ") + ins.avgCostPct.toFixed(1) + "%",
      t("متوسط هامش الربح: ", "Avg Profit Margin: ") + ins.avgMarginPct.toFixed(1) + "%",
      t("إجمالي الربح التقديري: ", "Total Estimated Profit: ") + ins.totalProfit.toFixed(2) + " " + cur,
      t("أطباق بتكلفة 35% فأكثر: ", "High-cost dishes (35%+): ") + ins.highCostCount
    ];
    if (dishes.length) {
      lines.push(t("أبرز التوصيات:", "Key Recommendations:"));
      ins.adviceList.forEach(function (a) {
        lines.push("- " + a.title + ": " + a.detail);
      });
    }
    return lines.join("\n");
  }

  function resolveHostContainer() {
    var app = document.getElementById("app");
    if (app) {
      var step = typeof st !== "undefined" && st && st.step ? st.step : "";
      if (step && step !== "result" && step !== "choice") return null;
      return app.querySelector(".card") || app;
    }
    return document.querySelector("main") || document.querySelector(".container") || document.body;
  }

  function renderBoardAndConsultation() {
    var host = resolveHostContainer();
    if (!host) return;

    var existing = document.querySelector(".mp-exec-board");
    if (existing) existing.remove();

    injectStylesOnce();

    var dishes = extractDishesData();
    var ins = computeInsights(dishes);
    var cur = getCurrency();
    var contact = getBrandContact();

    var board = document.createElement("section");
    board.className = "mp-exec-board";
    board.setAttribute("aria-label", t("لوحة القراءة السريعة والاستشارات", "Quick Overview & Advisory"));

    var head = document.createElement("div");
    head.className = "mp-board-head";

    var title = document.createElement("h3");
    title.className = "mp-board-title";
    title.textContent = t(
      "قراءة سريعة وواضحة للنتائج (للمدير والموظف)",
      "Clear Quick Overview (For Manager & Staff)"
    );

    var badge = document.createElement("span");
    badge.className = "mp-badge " + ins.healthStatus.tone;
    badge.textContent = ins.healthStatus.label;

    head.append(title, badge);

    var plainDesc = document.createElement("p");
    plainDesc.className = "mp-kpi-sub";
    plainDesc.style.marginBottom = "12px";
    plainDesc.textContent = ins.healthStatus.plainNote;

    var grid = document.createElement("div");
    grid.className = "mp-kpi-grid";

    var cards = [
      {
        lbl: t("عدد الأطباق المحللة", "Analyzed Dishes"),
        val: String(ins.count),
        sub: t("إجمالي الأصناف النشطة", "Total active menu items")
      },
      {
        lbl: t("متوسط نسبة التكلفة", "Avg. Food Cost %"),
        val: ins.avgCostPct.toFixed(1) + "%",
        sub: t("الأقل أفضل لثبات الربح", "Lower helps protect margins")
      },
      {
        lbl: t("متوسط هامش الربح", "Avg. Profit Margin"),
        val: ins.avgMarginPct.toFixed(1) + "%",
        sub: t(
          "صافي الربح التقديري: " + ins.totalProfit.toFixed(2) + " " + cur,
          "Est. profit: " + ins.totalProfit.toFixed(2) + " " + cur
        )
      },
      {
        lbl: t("أطباق تحتاج مراجعة", "Items Needing Review"),
        val: String(ins.highCostCount),
        sub: t("نسبة تكلفتها 35% أو أكثر", "Cost ratio at or above 35%")
      }
    ];

    cards.forEach(function (c) {
      var box = document.createElement("div");
      box.className = "mp-kpi";
      box.innerHTML =
        "<span class='mp-kpi-lbl'>" +
        c.lbl +
        "</span>" +
        "<span class='mp-kpi-val'>" +
        c.val +
        "</span>" +
        "<span class='mp-kpi-sub'>" +
        c.sub +
        "</span>";
      grid.appendChild(box);
    });

    var consult = document.createElement("div");
    consult.className = "mp-consult-box";

    var cTitle = document.createElement("h4");
    cTitle.style.margin = "0 0 8px 0";
    cTitle.textContent = t("الاستشارات والتوصيات العملية", "Advisory & Actionable Recommendations");
    consult.appendChild(cTitle);

    ins.adviceList.forEach(function (item) {
      var row = document.createElement("div");
      row.className = "mp-adv-item";
      row.innerHTML = "<strong>" + item.title + "</strong><p>" + item.detail + "</p>";
      consult.appendChild(row);
    });

    var ctaRow = document.createElement("div");
    ctaRow.className = "mp-cta-row";

    var summaryText = buildSummaryText(ins, dishes);

    var copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "mp-btn ghost";
    copyBtn.textContent = t("نسخ ملخص الاستشارة", "Copy Advisory Summary");
    copyBtn.onclick = function () {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(summaryText).catch(function () {});
      }
      copyBtn.textContent = t("تم نسخ الملخص ✓", "Copied ✓");
      setTimeout(function () {
        copyBtn.textContent = t("نسخ ملخص الاستشارة", "Copy Advisory Summary");
      }, 2000);
    };
    ctaRow.appendChild(copyBtn);

    if (contact.whatsapp) {
      var waBtn = document.createElement("a");
      waBtn.className = "mp-btn primary";
      waBtn.style.textDecoration = "none";
      waBtn.target = "_blank";
      waBtn.rel = "noopener noreferrer";
      var msgText =
        t("مرحباً، أرغب بطلب استشارة حول تحليل المنيو:\n\n", "Hello, I would like a menu consultation:\n\n") +
        summaryText;
      waBtn.href = "https://wa.me/" + contact.whatsapp + "?text=" + encodeURIComponent(msgText);
      waBtn.textContent = t("طلب استشارة عبر واتساب", "Request Consultation (WhatsApp)");
      ctaRow.appendChild(waBtn);
    } else if (contact.email) {
      var mailBtn = document.createElement("a");
      mailBtn.className = "mp-btn primary";
      mailBtn.style.textDecoration = "none";
      mailBtn.href =
        "mailto:" +
        encodeURIComponent(contact.email) +
        "?subject=" +
        encodeURIComponent(t("طلب استشارة - منيو برو", "Menu Pro Consultation Request")) +
        "&body=" +
        encodeURIComponent(summaryText);
      mailBtn.textContent = t("طلب استشارة بالبريد", "Request Consultation (Email)");
      ctaRow.appendChild(mailBtn);
    } else {
      var noteBtn = document.createElement("span");
      noteBtn.className = "mp-kpi-sub";
      noteBtn.style.alignSelf = "center";
      noteBtn.textContent = t(
        "أضف رقم واتساب أو البريد في app-config.js لتفعيل زر الحجز المباشر.",
        "Add whatsapp or email in app-config.js to enable direct booking."
      );
      ctaRow.appendChild(noteBtn);
    }

    consult.appendChild(ctaRow);
    board.append(head, plainDesc, grid, consult);

    var tableWrap = host.querySelector(".tbl");
    if (tableWrap) {
      host.insertBefore(board, tableWrap);
    } else if (host === document.body) {
      host.insertBefore(board, host.firstChild);
    } else {
      host.appendChild(board);
    }
  }

  function scheduleUpdate() {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(renderBoardAndConsultation, DEBOUNCE_MS);
  }

  var targetRoot = document.getElementById("app") || document.body;
  if (targetRoot) {
    var obs = new MutationObserver(function (mutations) {
      for (var i = 0; i < mutations.length; i++) {
        var added = mutations[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          if (added[j].nodeType === 1 && added[j].classList && added[j].classList.contains("mp-exec-board")) {
            return;
          }
        }
      }
      scheduleUpdate();
    });
    obs.observe(targetRoot, { childList: true, subtree: true });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", scheduleUpdate);
  } else {
    scheduleUpdate();
  }
})();
