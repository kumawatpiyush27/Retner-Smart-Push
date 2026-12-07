// Lets node:test import the app's extensionless imports ("./db.server"), which Vite resolves at build time.
import { register } from "node:module";
register("./resolve-ext.mjs", import.meta.url);
