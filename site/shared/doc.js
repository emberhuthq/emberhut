// Inner pages: mount Presence Orbs, copy buttons, mobile nav dismissal, and dynamic download buttons.
import { mountAll } from "./orb.js?v=c9b3e174a2";
import "./copy.js?v=c9b3e174a2";
import "./download.js?v=c9b3e174a2";

mountAll();

const mobileNav = document.querySelector(".nav-mobile");
mobileNav?.addEventListener("click", (e) => {
  if (e.target instanceof Element && e.target.closest("a")) {
    mobileNav.open = false;
  }
});
