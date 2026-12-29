(() => {
  const root = document.querySelector("[data-project-chat]");
  if (!root) return;
  const messages = root.querySelector("[data-chat-messages]");
  const members = root.querySelector("[data-chat-members]");
  const form = root.querySelector("[data-chat-form]");
  const photo = form.elements.photo;
  const photoName = root.querySelector("[data-chat-photo-name]");
  const api = root.dataset.api;
  let lastId = 0;
  const render = async () => {
    try {
      const response = await fetch(api, { headers: { Accept: "application/json" } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load project messages.");
      members.textContent = `Collaborators: ${data.members.join(", ")}`;
      for (const item of data.messages) {
        if (item.id <= lastId) continue;
        const article = document.createElement("article");
        article.className = "project-chat-message";
        const heading = document.createElement("strong");
        heading.textContent = item.sender_login;
        const body = document.createElement("p");
        body.textContent = item.body;
        article.append(heading, body);
        if (item.image_data) {
          const image = document.createElement("img");
          image.src = item.image_data;
          image.alt = `Photo shared by ${item.sender_login}`;
          image.loading = "lazy";
          article.append(image);
        }
        messages.append(article);
        lastId = item.id;
      }
      messages.scrollTop = messages.scrollHeight;
    } catch (error) {
      members.textContent = error.message;
    }
  };
  photo.addEventListener("change", () => { photoName.textContent = photo.files[0]?.name || ""; });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const body = form.elements.body.value.trim();
    let image_data = "";
    const file = photo.files[0];
    if (file) {
      if (file.size > 1024 * 1024) return alert("Choose a photo under 1 MB.");
      image_data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
    }
    try {
      const response = await fetch(api, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ body, image_data }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not send message.");
      form.reset();
      photoName.textContent = "";
      lastId = 0;
      messages.replaceChildren();
      await render();
    } catch (error) { alert(error.message); }
  });
  render();
  setInterval(render, 5000);
})();
