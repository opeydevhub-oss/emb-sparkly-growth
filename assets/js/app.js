(() => {
  "use strict";

  const sidebar = document.getElementById("sidebar");
  const menuButton = document.getElementById("menuButton");
  const toast = document.getElementById("toast");
  let toastTimer;

  function showToast(message) {
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add("show");
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove("show"), 2800);
  }

  menuButton?.addEventListener("click", () => {
    const isOpen = sidebar?.classList.toggle("open") ?? false;
    menuButton.setAttribute("aria-expanded", String(isOpen));
  });

  document.querySelectorAll(".nav-link").forEach((link) => {
    link.addEventListener("click", () => {
      document.querySelectorAll(".nav-link").forEach((item) => item.classList.remove("active"));
      link.classList.add("active");
      sidebar?.classList.remove("open");
      menuButton?.setAttribute("aria-expanded", "false");
    });
  });

  document.querySelectorAll(".period-option").forEach((button) => {
    button.addEventListener("click", () => {
      document.querySelectorAll(".period-option").forEach((item) => item.classList.remove("selected"));
      button.classList.add("selected");
      showToast("Reporting period selection is ready. Live metrics will be enabled after data connections are configured.");
    });
  });

  document.getElementById("connectButton")?.addEventListener("click", () => {
    document.getElementById("connections")?.scrollIntoView({ behavior: "smooth", block: "center" });
    showToast("Source connections will be enabled after secure authentication is in place.");
  });

  document.getElementById("exportButton")?.addEventListener("click", () => {
    showToast("Report export will be enabled when live reporting data is connected.");
  });

  if ("serviceWorker" in navigator && window.location.protocol.startsWith("http")) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/service-worker.js").catch((error) => {
        console.info("PWA service worker was not registered:", error);
      });
    });
  }
})();
