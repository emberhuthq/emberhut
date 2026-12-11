// Inner pages: mount Presence Orbs, copy buttons, mobile nav dismissal, and dynamic download buttons.
import { mountAll } from "./orb.js?v=f067307bea";
import "./copy.js?v=f067307bea";
import "./download.js?v=f067307bea";

mountAll();

const mobileNav = document.querySelector(".nav-mobile");
mobileNav?.addEventListener("click", (e) => {
  if (e.target instanceof Element && e.target.closest("a")) {
    mobileNav.open = false;
  }
});
