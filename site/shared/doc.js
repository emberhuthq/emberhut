// Inner pages: mount Presence Orbs, copy buttons, mobile nav dismissal, and dynamic download buttons.
import { mountAll } from "./orb.js?v=8a4c2f91e0";
import "./copy.js?v=8a4c2f91e0";
import "./download.js?v=8a4c2f91e0";

mountAll();

const mobileNav = document.querySelector(".nav-mobile");
mobileNav?.addEventListener("click", (e) => {
  if (e.target instanceof Element && e.target.closest("a")) {
    mobileNav.open = false;
  }
});
