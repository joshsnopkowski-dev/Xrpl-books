/* XRPL Books — minimal vanilla JS: accessible tabs + waitlist mailto helper (supports every form[data-waitlist]) */
(function () {
  "use strict";

  // ---- Tabs (WAI-ARIA tabs pattern, progressive: without JS all panels are visible) ----
  document.querySelectorAll("[data-tabs]").forEach(function (root) {
    var tabs = Array.prototype.slice.call(root.querySelectorAll('[role="tab"]'));
    function select(tab, focus) {
      tabs.forEach(function (t) {
        var on = t === tab;
        t.setAttribute("aria-selected", on ? "true" : "false");
        t.tabIndex = on ? 0 : -1;
        var panel = document.getElementById(t.getAttribute("aria-controls"));
        if (panel) panel.hidden = !on;
      });
      if (focus) tab.focus();
    }
    tabs.forEach(function (tab, i) {
      tab.addEventListener("click", function () { select(tab, false); });
      tab.addEventListener("keydown", function (ev) {
        var n = null;
        if (ev.key === "ArrowRight") n = tabs[(i + 1) % tabs.length];
        else if (ev.key === "ArrowLeft") n = tabs[(i - 1 + tabs.length) % tabs.length];
        else if (ev.key === "Home") n = tabs[0];
        else if (ev.key === "End") n = tabs[tabs.length - 1];
        if (n) { ev.preventDefault(); select(n, true); }
      });
    });
    var current = tabs.filter(function (t) { return t.getAttribute("aria-selected") === "true"; })[0] || tabs[0];
    if (current) select(current, false);
  });

  // ---- Waitlist forms (hero inline form + detailed form) ----
  function setupWaitlist(form) {
    var result = form.parentNode.querySelector(".result");
    if (!result) return;
    var resultText = result.querySelector(".result-text");
    var mailtoLink = result.querySelector(".mailto-link");
    var copyBtn = result.querySelector(".copy-btn");
    var to = form.getAttribute("data-email") || "josh@xrplbooks.com";
    var endpoint = form.getAttribute("data-endpoint") || "";
    var emailInput = form.querySelector('input[type="email"]');

    function collect() {
      var fd = new FormData(form);
      return {
        email: String(fd.get("email") || "").trim(),
        role: String(fd.get("role") || "").trim(),
        interests: fd.getAll("interest").map(String),
        note: String(fd.get("note") || "").trim(),
        source: "xrplbooks.com",
        submitted_at: new Date().toISOString()
      };
    }

    function buildMailto(d) {
      var subject = "XRPL Books waitlist: " + d.email;
      var lines = [
        "Please add me to the XRPL Books early-access waitlist.",
        "",
        "Email: " + d.email
      ];
      if (form.querySelector('[name="role"]')) lines.push("Role: " + (d.role || "(not specified)"));
      if (form.querySelector('[name="interest"]')) lines.push("Interested in: " + (d.interests.length ? d.interests.join(", ") : "(not specified)"));
      if (form.querySelector('[name="note"]')) lines.push("Note: " + (d.note || "(none)"));
      return "mailto:" + to + "?subject=" + encodeURIComponent(subject) + "&body=" + encodeURIComponent(lines.join("\r\n"));
    }

    function show(msg, href) {
      resultText.textContent = msg;
      mailtoLink.href = href;
      result.hidden = false;
    }

    function useMailto(d, prefix) {
      var href = buildMailto(d);
      show((prefix ? prefix + " " : "") + "Your email app should open with a prefilled message to " + to + ". If it doesn't, use the buttons below.", href);
      window.location.href = href;
    }

    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var d = collect();
      if (!d.email || !emailInput.checkValidity()) {
        emailInput.setAttribute("aria-invalid", "true");
        emailInput.focus();
        show("Please enter a valid email address.", "mailto:" + to);
        return;
      }
      emailInput.removeAttribute("aria-invalid");
      if (endpoint) {
        fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(d) })
          .then(function (r) {
            if (!r.ok) throw new Error("HTTP " + r.status);
            show("Thanks! You're on the waitlist.", "mailto:" + to);
            form.reset();
          })
          .catch(function () { useMailto(d, "The online form isn't available right now."); });
        return;
      }
      useMailto(d, "");
    });

    if (copyBtn) {
      copyBtn.addEventListener("click", function () {
        var done = function () { copyBtn.textContent = "Copied!"; setTimeout(function () { copyBtn.textContent = "Copy email address"; }, 2000); };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(to).then(done, function () { window.prompt("Copy this address:", to); });
        } else {
          window.prompt("Copy this address:", to);
        }
      });
    }
  }

  document.querySelectorAll("form[data-waitlist]").forEach(setupWaitlist);
})();
