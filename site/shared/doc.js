// Inner pages: mount Presence Orbs, copy buttons, mobile nav dismissal, and dynamic download buttons.
import { mountAll } from "./orb.js?v=750095d271";
import "./copy.js?v=750095d271";
import "./download.js?v=750095d271";

mountAll();

const mobileNav = document.querySelector(".nav-mobile");
mobileNav?.addEventListener("click", (e) => {
  if (e.target instanceof Element && e.target.closest("a")) {
    mobileNav.open = false;
  }
});
