import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Workspace } from "./Workspace";

function type(text: string): void {
  fireEvent.change(screen.getByLabelText(/text to analyze/i), { target: { value: text } });
}

describe("Workspace", () => {
  it("shows nothing but the input before any text is entered", () => {
    render(<Workspace />);
    expect(screen.getByTestId("status")).toHaveTextContent(/waiting for text/i);
    expect(screen.queryByTestId("original")).not.toBeInTheDocument();
  });

  it("highlights findings, lists them and shows the masked text", async () => {
    render(<Workspace />);
    type("Mail maria@example.org or call +34 612 345 678.");

    const highlights = await screen.findAllByTestId("highlight");
    expect(highlights.map((h) => h.dataset.type)).toEqual(["EMAIL", "PHONE"]);
    expect(screen.getAllByTestId("finding")).toHaveLength(2);
    expect(screen.getByTestId("status")).toHaveTextContent("2 findings");
    expect(screen.getByTestId("masked-output")).toHaveTextContent(
      "Mail [EMAIL_1] or call [PHONE_1].",
    );
  });

  it("changes the operator per entity type", async () => {
    render(<Workspace />);
    type("Card 4111 1111 1111 1111 ok");
    await screen.findAllByTestId("highlight");

    fireEvent.change(screen.getByLabelText(/masking for credit card/i), {
      target: { value: "asterisk" },
    });
    fireEvent.change(screen.getByLabelText(/characters to keep for credit card/i), {
      target: { value: "4" },
    });
    expect(screen.getByTestId("masked-output")).toHaveTextContent("Card **** **** **** 1111 ok");
  });

  it("applies one operator to every type at once", async () => {
    render(<Workspace />);
    type("a@b.co and 4111 1111 1111 1111");
    await screen.findAllByTestId("highlight");
    fireEvent.change(screen.getByLabelText(/set all types/i), { target: { value: "redact" } });
    const out = screen.getByTestId("masked-output").textContent;
    expect(out).toContain("█");
    expect(out).not.toContain("a@b.co");
  });

  it("never renders a stale analysis against newer text", async () => {
    render(<Workspace />);
    type("a@b.co");
    await screen.findAllByTestId("highlight");
    type("zz a@b.co");
    // Immediately after typing, panels still show the previous snapshot and status says so.
    expect(screen.getByTestId("status")).toHaveTextContent(/analyzing/i);
    const original = screen.getByTestId("original");
    expect(within(original).getByTestId("highlight")).toHaveTextContent("a@b.co");
    expect(original).toHaveTextContent(/^a@b\.co$/);
  });

  it("reports zero findings without hiding the coverage caveat", async () => {
    render(<Workspace />);
    type("Nothing sensitive here.");
    expect(await screen.findByText("0 findings")).toBeInTheDocument();
    expect(screen.getByTestId("coverage-notice")).toBeVisible();
  });

  it("loads the sample and clears it", async () => {
    render(<Workspace />);
    fireEvent.click(screen.getByRole("button", { name: /load sample/i }));
    expect((await screen.findAllByTestId("finding")).length).toBeGreaterThan(10);
    fireEvent.click(screen.getByRole("button", { name: /clear/i }));
    expect(screen.queryByTestId("original")).not.toBeInTheDocument();
  });

  it("shows the highlighted original and the masked text right below the input, side by side", async () => {
    render(<Workspace />);
    type("Write to maria.example@example.org today.");
    const original = await screen.findByTestId("original");
    const masked = screen.getByTestId("masked-output");
    const input = screen.getByLabelText(/text to analyze/i);
    const follows = (a: Node, b: Node): boolean =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

    expect(follows(input, original)).toBe(true);
    expect(follows(original, masked)).toBe(true);
    // Nothing that is not part of the input or the comparison sits between them.
    for (const id of ["coverage-notice", "review-panel"]) {
      const other = screen.queryByTestId(id);
      if (other) expect(follows(masked, other)).toBe(true);
    }
    expect(original.closest("[data-testid=live-view]")).toBe(
      masked.closest("[data-testid=live-view]"),
    );
    expect(await screen.findByText("1 finding")).toBeInTheDocument();
    expect(masked).toHaveTextContent("today");
    expect(masked).not.toHaveTextContent("maria.example@example.org");
  });
});

describe("long documents", () => {
  const long = "Contact ana.ruiz@example.org today.\n".repeat(1500);

  it("draws a prefix of a very long text, says so, and still masks all of it", async () => {
    render(<Workspace />);
    fireEvent.change(screen.getByLabelText(/text to analyze/i), { target: { value: long } });
    const notice = await screen.findByTestId("preview-more");
    expect(notice).toHaveTextContent(/first 30,0\d\d of 54,000 characters/i);
    expect(notice).toHaveTextContent(/whole text is analysed and masked/i);
    const drawn = screen.getByTestId("original").textContent.length;
    expect(drawn).toBeLessThan(31_000);
    expect(screen.getByTestId("masked-output")).toHaveTextContent("[EMAIL_1]");

    fireEvent.click(screen.getByRole("button", { name: /show the whole text/i }));
    expect(screen.queryByTestId("preview-more")).not.toBeInTheDocument();
    expect(screen.getByTestId("original").textContent.length).toBe(long.length);
  }, 30_000);

  it("shows the first findings and the rest on request", async () => {
    render(<Workspace />);
    fireEvent.change(screen.getByLabelText(/text to analyze/i), {
      target: {
        value: "Mail ana.ruiz@example.org\n".repeat(1) + "x@example.org y@example.net ".repeat(15),
      },
    });
    await screen.findAllByTestId("highlight");
    await waitFor(() => {
      expect(screen.getAllByTestId("finding")).toHaveLength(20);
    });
    fireEvent.click(screen.getByRole("button", { name: /show all \d+ findings/i }));
    expect(screen.getAllByTestId("finding").length).toBeGreaterThan(20);
  });
});

describe("restore after an AI chat", () => {
  it("puts the original values back into a reply, and says what it cannot restore", async () => {
    render(<Workspace />);
    type("Mail maria@example.org or call +34 612 345 678.");
    await screen.findAllByTestId("highlight");

    const panel = screen.getByTestId("restore-panel");
    expect(panel).toHaveTextContent(/pseudonymized, not anonymous/i);
    fireEvent.change(within(panel).getByLabelText(/text with placeholders/i), {
      target: { value: "Write to [EMAIL_1] or [PHONE_1]. Ignore [EMAIL_7]." },
    });
    expect(screen.getByTestId("restore-output")).toHaveTextContent(
      "Write to maria@example.org or +34 612 345 678. Ignore [EMAIL_7].",
    );
    expect(within(panel).getByRole("status")).toHaveTextContent(/2 placeholders restored/);
    expect(within(panel).getByRole("status")).toHaveTextContent("[EMAIL_7]");
  });

  it("is hidden when no type can be reversed", async () => {
    render(<Workspace />);
    type("Mail maria@example.org");
    await screen.findAllByTestId("highlight");
    fireEvent.change(screen.getByLabelText(/masking for email/i), { target: { value: "redact" } });
    expect(screen.queryByTestId("restore-panel")).not.toBeInTheDocument();
  });
});
