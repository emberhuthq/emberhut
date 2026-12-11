// The home page: scroll-in reveals, the plain download buttons, the Presence Orb beside Second's reply, and the one
// example card.
import "./shared/reveal.js?v=879bfdad7a";
import "./shared/download.js?v=879bfdad7a";
import { mountAll } from "./shared/orb.js?v=879bfdad7a";
import { demo } from "./shared/demo.js?v=879bfdad7a";

mountAll();
demo(document.querySelector("[data-demo]"));
