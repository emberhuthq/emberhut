// Inner pages: mount Presence Orbs, copy buttons, mobile nav dismissal, and dynamic download buttons.
import { mountAll } from "./orb.js?v=9b07135a15";
import "./copy.js?v=9b07135a15";
import "./download.js?v=9b07135a15";

mountAll();

const mobileNav = document.querySelector(".nav-mobile");
mobileNav?.addEventListener("click", (e) => {
  if (e.target instanceof Element && e.target.closest("a")) {
    mobileNav.open = false;
  }
});
