(() => {
  document.querySelectorAll("form").forEach((form) => {
    const all = form.querySelector("input[name='all_files']");
    const files = [...form.querySelectorAll("input[name='allowed_files']")];
    if (!all) return;
    all.addEventListener("change", () => {
      if (all.checked) files.forEach((file) => { file.checked = false; });
    });
    files.forEach((file) => file.addEventListener("change", () => {
      if (file.checked) all.checked = false;
      else if (!files.some((item) => item.checked)) all.checked = true;
    }));
  });
})();
