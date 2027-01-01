const tg = window.Telegram && window.Telegram.WebApp;
if (tg) tg.ready();

const $ = (id) => document.getElementById(id);
const quiz = $("quiz");

function show(text) {
  const p = document.createElement("p");
  p.textContent = text;
  quiz.replaceChildren(p);
}

async function request(url, options) {
  const res = await fetch(url, options);
  const body = await res.json();
  if (!res.ok) throw new Error(typeof body.detail === "string" ? body.detail : "Ma'lumotlarni tekshiring");
  return body;
}

function render(questions, student) {
  const form = document.createElement("form");
  questions.forEach((item, i) => {
    const set = document.createElement("fieldset");
    const legend = document.createElement("legend");
    legend.textContent = `${i + 1}. ${item.q}`;
    set.append(legend);
    item.options.forEach((option, j) => {
      const label = document.createElement("label");
      const radio = document.createElement("input");
      Object.assign(radio, { type: "radio", name: `q${i}`, value: j, required: true });
      label.append(radio, ` ${option}`);
      set.append(label);
    });
    form.append(set);
  });
  const button = document.createElement("button");
  button.textContent = "Yakunlash";
  form.append(button);
  form.onsubmit = async (event) => {
    event.preventDefault();
    button.disabled = true;
    const answers = questions.map((_, i) => Number(form.elements[`q${i}`].value));
    try {
      const result = await request("/api/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...student, answers, init_data: tg ? tg.initData : "" }),
      });
      show(`Natija: ${result.score}/${result.total}. Darajangiz: ${result.level}`);
    } catch (error) {
      button.disabled = false;
      alert(error.message);
    }
  };
  quiz.replaceChildren(form);
}

$("nextBtn").onclick = async () => {
  const student = {
    first_name: $("firstName").value.trim(),
    last_name: $("lastName").value.trim(),
    phone: $("phone").value.trim(),
    subject: $("subject").value,
  };
  if (!student.first_name || !student.last_name || student.phone.length < 7) {
    show("Ism, familiya va telefon raqamni to'liq kiriting.");
    return;
  }
  try {
    render(await request(`/api/questions?subject=${encodeURIComponent(student.subject)}`), student);
  } catch (error) {
    show(error.message);
  }
};
