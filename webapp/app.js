const tg = window.Telegram && window.Telegram.WebApp;
if (tg) tg.ready();

const $ = (id) => document.getElementById(id);
const quiz = $("quiz");

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function show(text) {
  quiz.replaceChildren(el("div", { className: "card message", textContent: text }));
}

async function post(url, data) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(typeof body.detail === "string" ? body.detail : "Ma'lumotlarni tekshiring");
  return body;
}

function restart() {
  quiz.replaceChildren();
  $("start").hidden = false;
  window.scrollTo({ top: 0 });
}

function showResult(questions, submission, result) {
  const number = el("span", { textContent: `${result.score}/${result.total}` });
  const ring = el("div", { className: "ring" }, number);
  ring.style.setProperty("--p", (result.score * 100) / result.total);

  const status = el("p", { textContent: "Natijangizni adminga yuborasizmi?" });
  const send = el("button", { type: "button", textContent: "Adminga yuborish" });
  const skip = el("button", { type: "button", className: "plain", textContent: "Yubormaslik" });
  const again = el("button", { type: "button", textContent: `Yana test yechish (${result.level} daraja)` });
  again.onclick = async () => {
    again.disabled = true;
    const { answers, init_data, ...student } = submission;
    await startTest({ ...student, level: result.level });
  };
  const home = el("button", { type: "button", className: "plain", textContent: "Boshqa fan tanlash" });
  home.onclick = restart;

  const done = (text) => {
    status.textContent = text;
    send.hidden = skip.hidden = true;
  };
  skip.onclick = () => done("Natija yuborilmadi.");
  send.onclick = async () => {
    send.disabled = skip.disabled = true;
    status.textContent = "Yuborilmoqda...";
    try {
      await post("/api/send", submission);
      done("Natijangiz adminga yuborildi.");
    } catch (error) {
      send.disabled = skip.disabled = false;
      status.textContent = error.message;
    }
  };

  const review = result.review.map((item, i) => {
    const card = el(
      "div",
      { className: item.correct ? "card review" : "card review wrong" },
      el("strong", { textContent: `${i + 1}. ${questions[i].q}` }),
      el("p", { textContent: item.correct ? `To'g'ri: ${item.right_answer}` : `Xato. To'g'ri javob: ${item.right_answer}` }),
    );
    card.style.animationDelay = `${0.1 + i * 0.07}s`;
    return card;
  });

  quiz.replaceChildren(
    el("div", { className: "card result" }, ring, el("h2", { textContent: `Darajangiz: ${result.level}` }), status, send, skip, again, home),
    ...review,
  );
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function render(questions, student) {
  const bar = el("div", { className: "bar" });
  const form = el("form", {}, el("div", { className: "progress" }, bar));
  questions.forEach((item, i) => {
    const set = el("fieldset", {}, el("legend", { textContent: `${i + 1}. ${item.q}` }));
    set.style.animationDelay = `${i * 0.07}s`;
    item.options.forEach((option, j) => {
      const radio = el("input", { type: "radio", name: `q${i}`, value: j, required: true });
      set.append(el("label", {}, radio, el("span", { textContent: option })));
    });
    form.append(set);
  });
  const button = el("button", { textContent: "Yakunlash" });
  form.append(button);
  form.onchange = () => {
    bar.style.width = `${(form.querySelectorAll("input:checked").length * 100) / questions.length}%`;
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    button.disabled = true;
    const submission = {
      ...student,
      answers: questions.map((_, i) => Number(form.elements[`q${i}`].value)),
      init_data: tg ? tg.initData : "",
    };
    try {
      showResult(questions, submission, await post("/api/submit", submission));
    } catch (error) {
      button.disabled = false;
      alert(error.message);
    }
  };
  $("start").hidden = true;
  quiz.replaceChildren(form);
  window.scrollTo({ top: 0 });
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
  await startTest(student);
};

async function startTest(student) {
  try {
    const query = new URLSearchParams({ subject: student.subject });
    if (student.level) query.set("level", student.level);
    const res = await fetch(`/api/questions?${query}`);
    const body = await res.json();
    if (!res.ok) throw new Error(body.detail);
    render(body, student);
  } catch (error) {
    show(error.message);
  }
}
