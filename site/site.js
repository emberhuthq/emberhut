// The home page: scroll-in reveals, the plain download buttons, the Presence Orb beside Second's reply, the one
// example card, and the feature showcase.
import "./shared/reveal.js?v=4813882d51";
import "./shared/download.js?v=4813882d51";
import { mountAll } from "./shared/orb.js?v=4813882d51";
import { demo } from "./shared/demo.js?v=4813882d51";
import { mountShowcase } from "./shared/features.js?v=4813882d51";

mountAll();
demo(document.querySelector("[data-demo]"));
mountShowcase();
