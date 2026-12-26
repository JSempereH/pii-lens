import { configure } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

// Waiting for something to appear gives up after one second by default, which a busy computer exceeds.
configure({ asyncUtilTimeout: 4000 });
