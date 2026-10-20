// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

vi.mock("@/lib/runService", () => ({
  isLive: true,
  parseGithubUrl: () => null,
  validateRepository: vi.fn(),
}));

import { NewRunScreen } from "./NewRunScreen";

it("requires a test or expectation for an issue and forwards an existing test", async () => {
  const onAnalyze = vi.fn();
  render(<NewRunScreen onAnalyze={onAnalyze} />);

  fireEvent.change(screen.getByPlaceholderText(/local path/i), {
    target: { value: "/repo" },
  });
  const launch = screen.getByRole("button", { name: /Launch Autonomous Analysis/i });
  expect(launch.hasAttribute("disabled")).toBe(false);

  fireEvent.change(screen.getByPlaceholderText("Describe the behavior that needs fixing"), {
    target: { value: "Shell script accepted as image" },
  });
  expect(launch.hasAttribute("disabled")).toBe(true);

  fireEvent.change(screen.getByLabelText(/Failing pytest test/i), {
    target: { value: "tests/test_upload.py::test_reject_script" },
  });
  fireEvent.change(screen.getByLabelText(/Expected behavior/i), {
    target: { value: "Reject .sh files" },
  });
  fireEvent.change(screen.getByLabelText(/Suspected source file/i), {
    target: { value: "app/uploads.py" },
  });
  expect(launch.hasAttribute("disabled")).toBe(false);

  fireEvent.click(launch);
  await waitFor(() =>
    expect(onAnalyze).toHaveBeenCalledWith("/repo", {
      description: "Shell script accepted as image",
      targetTest: "tests/test_upload.py::test_reject_script",
      expectedBehavior: "Reject .sh files",
      targetFile: "app/uploads.py",
    }),
  );
});

it("allows test generation from an issue and expected behavior", async () => {
  const onAnalyze = vi.fn();
  render(<NewRunScreen onAnalyze={onAnalyze} />);
  fireEvent.change(screen.getByPlaceholderText(/local path/i), { target: { value: "/repo" } });
  fireEvent.change(screen.getByLabelText(/Reported issue/i), { target: { value: "Wrong total" } });
  const launch = screen.getByRole("button", { name: /Launch Autonomous Analysis/i });
  expect(launch.hasAttribute("disabled")).toBe(true);
  fireEvent.change(screen.getByLabelText(/Expected behavior/i), {
    target: { value: "Multiply price by count" },
  });
  expect(launch.hasAttribute("disabled")).toBe(false);
  fireEvent.click(launch);
  await waitFor(() =>
    expect(onAnalyze).toHaveBeenCalledWith("/repo", {
      description: "Wrong total",
      targetTest: "",
      expectedBehavior: "Multiply price by count",
      targetFile: "",
    }),
  );
});
