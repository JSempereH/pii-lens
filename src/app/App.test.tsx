import { render, screen } from "@testing-library/react";
import { App } from "./App";

describe("App shell", () => {
  it("states the privacy promise and the legal disclaimer", () => {
    render(<App />);
    expect(screen.getByTestId("privacy-badge")).toHaveTextContent(/100% in your browser/i);
    expect(screen.getByTestId("disclaimer")).toHaveTextContent(/not a guarantee of anonymization/i);
    expect(screen.getByTestId("disclaimer")).toHaveTextContent(/remains personal data/i);
  });

  it("warns that only the rules layer is active until the model is on", () => {
    render(<App />);
    expect(screen.getByTestId("coverage-notice")).toHaveTextContent(
      /does not mean the text is free/i,
    );
  });
});

describe("limits section", () => {
  it("states what the tool cannot do on the page itself", () => {
    render(<App />);
    const limits = screen.getByTestId("limits");
    expect(limits).toHaveTextContent(/cannot promise/i);
    expect(limits).toHaveTextContent(/not anonymous/i);
    expect(limits).toHaveTextContent(/OCR, which misreads characters/i);
    expect(limits).toHaveTextContent(/IP address/i);
  });
});
