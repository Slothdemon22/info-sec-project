// @vitest-environment jsdom
import "./setup";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { ApiClient, ApiRequestError } from "../src/api";
import { AuthProvider, useAuth } from "../src/auth";
import { ChangePasswordModal } from "../src/components/ChangePasswordModal";
import { fakeAuthApi, renderUi } from "./utils";

function Page({ onClose }: { onClose: () => void }) {
  const { status } = useAuth();
  return <><p data-testid="status">{status}</p><ChangePasswordModal opened onClose={onClose} /></>;
}

async function setup(change?: ApiRequestError) {
  const fake = fakeAuthApi({ me: "analyst" });
  if (change) fake.auth.changePassword.mockRejectedValueOnce(change);
  const onClose = vi.fn();
  renderUi(<AuthProvider api={fake.endpoints} client={new ApiClient()}><Page onClose={onClose} /></AuthProvider>);
  await waitFor(() => expect(screen.getByTestId("status").textContent).toBe("signedIn"));
  return { ...fake, onClose };
}

const field = (label: RegExp) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: RegExp, value: string) => fireEvent.change(field(label), { target: { value } });
const submit = () => screen.getByRole("button", { name: "Change password" }) as HTMLButtonElement;

describe("ChangePasswordModal", () => {
  it("cannot be submitted until everything is valid", async () => {
    await setup();
    expect(submit().disabled).toBe(true);
    type(/^current password/i, "old-password-123");
    type(/^new password/i, "violet-harbor-lantern-42");
    expect(submit().disabled).toBe(true); // not repeated yet
    type(/repeat new password/i, "violet-harbor-lantern-42");
    expect(submit().disabled).toBe(false);
  });

  it("shows which rules a weak new password breaks", async () => {
    await setup();
    type(/^new password/i, "short");
    expect(screen.getByText("Use at least 12 characters.")).toBeTruthy();
    type(/^new password/i, "aaaaaaaaaaaaaaaa");
    expect(screen.getByText("Use a wider mix of characters.")).toBeTruthy();
    type(/^new password/i, "Password123456");
    expect(screen.getByText("This password is too common.")).toBeTruthy();
  });

  it("rejects a new password that contains the username", async () => {
    await setup();
    type(/^new password/i, "analyst-user-is-here-1");
    expect(screen.getByText("Do not include your username.")).toBeTruthy();
  });

  it("says when the repeated password does not match", async () => {
    await setup();
    type(/^new password/i, "violet-harbor-lantern-42");
    type(/repeat new password/i, "violet-harbor-lantern-43");
    expect(screen.getByText("The passwords do not match.")).toBeTruthy();
    expect(submit().disabled).toBe(true);
  });

  it("will not accept the same password again", async () => {
    await setup();
    type(/^current password/i, "violet-harbor-lantern-42");
    type(/^new password/i, "violet-harbor-lantern-42");
    type(/repeat new password/i, "violet-harbor-lantern-42");
    expect(screen.getByText("Choose a password different from the current one.")).toBeTruthy();
    expect(submit().disabled).toBe(true);
  });

  it("changes the password and signs the user out", async () => {
    const { auth, onClose } = await setup();
    type(/^current password/i, "old-password-123");
    type(/^new password/i, "violet-harbor-lantern-42");
    type(/repeat new password/i, "violet-harbor-lantern-42");
    fireEvent.click(submit());
    await waitFor(() => expect(screen.getByTestId("status").textContent).toBe("signedOut"));
    expect(auth.changePassword).toHaveBeenCalledWith("old-password-123", "violet-harbor-lantern-42");
    expect(onClose).toHaveBeenCalled();
  });

  it("says the current password is wrong, clears it, and stays signed in", async () => {
    const { auth } = await setup(new ApiRequestError("FORBIDDEN", 403));
    type(/^current password/i, "wrong-password-1");
    type(/^new password/i, "violet-harbor-lantern-42");
    type(/repeat new password/i, "violet-harbor-lantern-42");
    fireEvent.click(submit());
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("The current password is not correct.");
    expect(field(/^current password/i).value).toBe("");
    expect(screen.getByTestId("status").textContent).toBe("signedIn");
    expect(auth.changePassword).toHaveBeenCalledTimes(1);
  });

  it("clears what was typed when cancelled", async () => {
    const { onClose } = await setup();
    type(/^current password/i, "something");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalled();
    expect(field(/^current password/i).value).toBe("");
  });
});
