// Plain-DOM stand-ins for the ATS widgets that tripped the pilot, so the tests need no React:
// react-select comboboxes (fuzzy filter: typing "US" lists Australia first), remote location search,
// Ashby yes/no buttons, Lever's resume parser that overwrites the name. Submit only sets a flag.
window.submitted = false;
document.addEventListener("submit", (e) => {
  e.preventDefault();
  window.submitted = true;
});

const fuzzy = (q, s) => {
  let i = 0;
  for (const c of s.toLowerCase()) if (c === q[i]) i++;
  return i === q.length;
};

for (const ph of document.querySelectorAll("[data-combo]")) {
  const id = ph.dataset.combo;
  const options = ph.dataset.options.split("|");
  const remote = "remote" in ph.dataset;
  const inline = "inline" in ph.dataset; // Ashby: the chosen value shows in the input itself
  ph.outerHTML = `<div class="field"><label id="${id}-label" for="${id}">${ph.dataset.label}</label>
    <div class="select__container"><div class="select__control"><div class="select__value-container">
      <div class="select__placeholder">Select...</div>
      <input id="${id}" role="combobox" aria-controls="${id}-listbox" aria-expanded="false" ${ph.dataset.required ? 'aria-required="true"' : ""}>
    </div></div><div class="select__menu" id="${id}-listbox" role="listbox" hidden></div></div></div>`;
  const input = document.getElementById(id);
  const menu = document.getElementById(id + "-listbox");
  const show = (list) => {
    menu.replaceChildren(
      ...list.map((t, i) => {
        const o = Object.assign(document.createElement("div"), { role: "option", id: `${id}-option-${i}`, textContent: t });
        o.setAttribute("role", "option");
        o.onclick = () => {
          if (inline) input.value = t;
          else {
            input.value = "";
            input.parentElement.querySelector(".select__placeholder, .select__single-value").outerHTML = `<div class="select__single-value">${t}</div>`;
          }
          menu.hidden = true;
        };
        return o;
      }),
    );
    menu.hidden = !list.length;
  };
  input.addEventListener("keydown", (e) => e.key === "ArrowDown" && !remote && show(options));
  input.addEventListener("keydown", (e) => e.key === "Escape" && (menu.hidden = true));
  input.addEventListener("input", () => {
    const q = input.value.toLowerCase();
    if (remote) setTimeout(() => show(q.length < 2 ? [] : options.filter((o) => o.toLowerCase().includes(q))), 300);
    else show(options.filter((o) => fuzzy(q, o)).sort((a, b) => a.localeCompare(b)));
  });
}

for (const g of document.querySelectorAll("._yesno")) {
  for (const b of g.querySelectorAll("button")) {
    b.onclick = () => {
      g.querySelectorAll("button").forEach((x) => (x.className = ""));
      b.className = "_active_";
    };
  }
}

const lever = document.querySelector("[data-lever-parse]");
lever?.addEventListener("change", () => setTimeout(() => (document.querySelector("[name=name]").value = "SARAN R (parsed)"), 2500));
