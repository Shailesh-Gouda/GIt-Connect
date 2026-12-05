(() => {
  for (const button of document.querySelectorAll("[data-vscode-live-pair]")) {
    button.addEventListener("click", async () => {
      button.disabled = true;
      const oldText = button.textContent;
      button.textContent = "Preparing VS Code link…";
      try {
        const response = await fetch(button.dataset.pairUrl, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "Could not create a VS Code link.");
        window.location.href = data.vscode_url;
        button.textContent = "VS Code link opened";
      } catch (error) {
        window.alert(error.message || "Could not connect VS Code.");
        button.textContent = oldText;
        button.disabled = false;
      }
    });
  }
})();
