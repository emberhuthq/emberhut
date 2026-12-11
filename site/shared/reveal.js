// Reveal: elements with .reveal fade up the first time they scroll into view. Without JS they're simply shown.
document.documentElement.classList.replace("no-js", "js");
const els = [...document.querySelectorAll(".reveal")];
const io = new IntersectionObserver(
  (es) => {
    for (const e of es) {
      if (e.isIntersecting) {
        e.target.classList.add("is-in");
        io.unobserve(e.target);
      }
    }
  },
  { rootMargin: "160px 0px 160px 0px" },
);
const sweep = () => {
  const limit = window.innerHeight + 160;
  for (const el of els) {
    if (!el.classList.contains("is-in") && el.getBoundingClientRect().top <= limit) {
      el.classList.add("is-in");
      io.unobserve(el);
    }
  }
};
els.forEach((el) => io.observe(el));
window.addEventListener("scroll", sweep, { passive: true });
window.addEventListener("hashchange", sweep, { passive: true });
sweep();
