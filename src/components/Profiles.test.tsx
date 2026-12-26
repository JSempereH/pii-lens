import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { BUILTIN_PROFILES, profileFile } from "../core/profiles";
import { setLang } from "../i18n";
import { Workspace } from "./Workspace";

afterEach(() => {
  setLang("en");
});

const type = (value: string): void => {
  fireEvent.change(screen.getByLabelText("Text to analyze"), { target: { value } });
};

describe("profiles in the workspace", () => {
  it("publishes identity documents the AEPD's way and leaves other numbers covered", async () => {
    render(<Workspace />);
    type("DNI 12345678Z, afiliación 281234567840.");
    fireEvent.change(screen.getByLabelText("What is the document for?"), {
      target: { value: "publish" },
    });
    await waitFor(() => {
      expect(screen.getByTestId("masked-output")).toHaveTextContent(
        "DNI ***4567**, afiliación ████████.",
      );
    });
  });

  it("loads a profile file with its lists, and lets a value of a readable type be masked", async () => {
    render(<Workspace />);
    type("Halcón vence el 03/04/1990 y el 05/06/1991.");
    const file = profileFile(
      {
        ...BUILTIN_PROFILES.default,
        name: "Mine",
        leave: ["DATE"],
        terms: [{ text: "Halcón", type: "CUSTOM" }],
      },
      true,
    );
    fireEvent.change(screen.getByLabelText("Load a profile"), {
      target: { files: [new File([file], "p.json")] },
    });
    await waitFor(() => {
      expect(screen.getByTestId("masked-output")).toHaveTextContent(
        "[CUSTOM_1] vence el 03/04/1990 y el 05/06/1991.",
      );
    });
    expect(screen.getByLabelText("What is the document for?")).toHaveDisplayValue("Mine");
    fireEvent.click(screen.getByRole("button", { name: "Mask again 03/04/1990" }));
    await waitFor(() => {
      expect(screen.getByTestId("masked-output")).toHaveTextContent(
        "[CUSTOM_1] vence el [DATE_1] y el 05/06/1991.",
      );
    });
    fireEvent.click(screen.getByRole("button", { name: "Ignore 03/04/1990" }));
    await waitFor(() => {
      expect(screen.getByTestId("masked-output")).toHaveTextContent(/el 03\/04\/1990 y/);
    });
  });

  it("changes nothing when the file is not a profile", async () => {
    render(<Workspace />);
    fireEvent.change(screen.getByLabelText("Load a profile"), {
      target: { files: [new File(["{}"], "p.json")] },
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("not a PII Lens profile");
    expect(screen.getByLabelText("What is the document for?")).toHaveValue("default");
  });

  it("speaks Spanish without losing the text", () => {
    render(<Workspace />);
    type("Correo a@example.org");
    setLang("es");
    return waitFor(() => {
      expect(screen.getByLabelText("Texto para analizar")).toHaveValue("Correo a@example.org");
      expect(screen.getByLabelText("¿Para qué es el documento?")).toBeInTheDocument();
    });
  });
});
