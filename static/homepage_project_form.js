(() => {
  const form = document.querySelector(".portfolio-project-add-form");
  if (!form) return;
  const select = form.querySelector("[data-project-category]");
  const updateAction = () => {
    form.action = form.dataset.actionTemplate.replace("__CATEGORY__", encodeURIComponent(select.value));
  };
  select.addEventListener("change", updateAction);
  updateAction();
})();
