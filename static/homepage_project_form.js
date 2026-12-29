(() => {
  const form = document.querySelector(".portfolio-project-add-form");
  if (!form) return;
  const select = form.querySelector("[data-project-category]");
  const updateAction = () => {
    form.action = form.dataset.actionTemplate.replace("/0/feature", `/${encodeURIComponent(select.value)}/feature`);
  };
  select.addEventListener("change", updateAction);
  updateAction();
})();
