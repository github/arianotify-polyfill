import { expect } from "@esm-bundle/chai";

function spyOn(object, methodName) {
  const calls = [];
  const method = object[methodName];

  object[methodName] = function (...args) {
    calls.push(args);
    return method.call(this, ...args);
  };

  return calls;
}

export async function tests() {
  describe("ariaNotify polyfill", () => {
    let container;

    beforeEach(() => {
      container = document.querySelector("[data-should-contain-live-region]");
      if (!container) {
        throw new Error("Expected a live-region test container");
      }

      for (const liveRegion of Array.from(container.children).filter((node) =>
        node.tagName.match(/-live-region/i)
      )) {
        liveRegion.remove();
      }
    });

    it("routes polite messages to the polite live region", async () => {
      container.ariaNotify("Normal-priority message");
      const liveRegions = Array.from(container.children).filter((node) =>
        node.tagName.match(/-live-region/i)
      );
      expect(liveRegions).to.have.length(1);

      const liveRegion = liveRegions[0];
      expect(liveRegion.tagName.match(/^polite-live-region/i)).to.not.equal(null);
      expect(liveRegion.ariaLive).to.equal("polite");

      const calls = spyOn(liveRegion, "handleMessage");

      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(calls).to.have.length(1);
      expect(calls[0][1]).to.equal("Normal-priority message");
    });

    it("routes assertive messages to the assertive live region", async () => {
      container.ariaNotify("High-priority message", { priority: "high" });
      const liveRegions = Array.from(container.children).filter((node) =>
        node.tagName.match(/-live-region/i)
      );
      expect(liveRegions).to.have.length(1);

      const liveRegion = liveRegions[0];
      expect(liveRegion.tagName.match(/^assertive-live-region/i)).to.not.equal(null);
      expect(liveRegion.ariaLive).to.equal("assertive");

      const calls = spyOn(liveRegion, "handleMessage");

      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(calls).to.have.length(1);
      expect(calls[0][1]).to.equal("High-priority message");
    });

    describe("hidden sources", () => {
      let parent;
      let target;

      beforeEach(() => {
        parent = document.createElement("div");
        target = document.createElement("button");
        parent.append(target);
        container.append(parent);
      });

      afterEach(() => parent.remove());

      async function expectIgnored() {
        target.ariaNotify("Hidden");
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(container.querySelectorAll("[aria-live]").length).to.equal(0);
      }

      for (const [reason, hide] of [
        ["hidden", () => target.setAttribute("hidden", "")],
        ["hidden until found", () => target.setAttribute("hidden", "until-found")],
        ["a hidden ancestor", () => parent.setAttribute("hidden", "")],
        ["skipped content", () => parent.style.setProperty("content-visibility", "hidden")],
        ["display: none", () => parent.style.setProperty("display", "none")],
        ["visibility: hidden", () => parent.style.setProperty("visibility", "hidden")],
        ["visibility: collapse", () => target.style.setProperty("visibility", "collapse")],
        ["aria-hidden", () => target.setAttribute("aria-hidden", "true")],
        ["an aria-hidden ancestor", () => parent.setAttribute("aria-hidden", "TrUe")],
      ]) {
        it(`does not create a live region for ${reason}`, async () => {
          target.setAttribute("aria-hidden", "false");
          hide();
          await expectIgnored();
        });
      }

      for (const attr of ["aria-hidden", "inert"]) {
        it(`checks ${attr} on the assigned slot`, async () => {
          const slot = document.createElement("slot");
          slot.setAttribute(attr, "true");
          parent.attachShadow({ mode: "open" }).append(slot);
          await expectIgnored();
        });
      }

      it("allows visible controls in forms with named fields", async () => {
        const form = document.createElement("form");
        for (const name of ["matches", "hasAttribute"]) {
          const field = document.createElement("input");
          field.name = name;
          form.append(field);
        }
        parent.append(form);
        form.append(target);

        target.ariaNotify("Saved");
        const region = container.querySelector("[aria-live]");
        const calls = spyOn(region, "handleMessage");
        await new Promise((resolve) => setTimeout(resolve, 500));
        expect(calls.map(([, text]) => text)).to.deep.equal(["Saved"]);
      });

      function formWithOwnerDocumentField() {
        const form = document.createElement("form");
        const field = document.createElement("input");
        field.name = "ownerDocument";
        form.append(field);
        return form;
      }

      it("ignores aria-hidden on the body for forms with an ownerDocument field", async () => {
        const form = formWithOwnerDocumentField();
        parent.append(form);
        document.body.setAttribute("aria-hidden", "true");
        try {
          form.ariaNotify("Saved");
          const region = container.querySelector("[aria-live]");
          expect(region).to.exist;
          const calls = spyOn(region, "handleMessage");
          await new Promise((resolve) => setTimeout(resolve, 500));
          expect(calls.map(([, text]) => text)).to.deep.equal(["Saved"]);
        } finally {
          document.body.removeAttribute("aria-hidden");
        }
      });

      it("skips a form with an ownerDocument field outside the active modal", async () => {
        const form = formWithOwnerDocumentField();
        const dialog = document.createElement("dialog");
        document.body.append(form, dialog);
        try {
          dialog.showModal();
          form.ariaNotify("Outside");
          await new Promise((resolve) => setTimeout(resolve, 300));
          expect(document.querySelectorAll("[aria-live]").length).to.equal(0);
        } finally {
          dialog.close();
          dialog.remove();
          form.remove();
        }
      });

      it("allows visible descendants and focused controls", async () => {
        parent.style.visibility = "hidden";
        target.style.visibility = "visible";
        target.ariaNotify("Visible");
        const region = container.querySelector("[aria-live]");
        const calls = spyOn(region, "handleMessage");

        target.focus();
        parent.setAttribute("aria-hidden", "true");
        target.ariaNotify("Focused");

        await new Promise((resolve) => setTimeout(resolve, 750));
        expect(calls.map(([, text]) => text)).to.deep.equal(["Visible", "Focused"]);
      });

      it("skips sources hidden at the call or when their turn arrives", async () => {
        container.ariaNotify("First");
        const region = container.querySelector("[aria-live]");
        const calls = spyOn(region, "handleMessage");

        parent.hidden = true;
        parent.ariaNotify("Hidden at call");
        parent.hidden = false;
        target.ariaNotify("Hidden while waiting");
        target.hidden = true;

        // Existing inert checks still apply only when the message is processed.
        parent.inert = true;
        parent.ariaNotify("Last");
        parent.inert = false;

        await new Promise((resolve) => setTimeout(resolve, 1100));
        expect(calls.map(([, text]) => text)).to.deep.equal(["First", "Last"]);
      });
    });
  });
}
