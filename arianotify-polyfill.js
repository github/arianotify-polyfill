// @ts-check

const domAPIsAreAvailable =
  typeof globalThis.Element !== "undefined" &&
  typeof globalThis.Document !== "undefined";
const shouldBypassNativeAriaNotify =
  /** @type {typeof globalThis & {__bypassNativeAriaNotify?: boolean}} */ (
    globalThis
  ).__bypassNativeAriaNotify === true;

if (
  domAPIsAreAvailable &&
  (shouldBypassNativeAriaNotify ||
    !("ariaNotify" in Element.prototype) ||
    !("ariaNotify" in Document.prototype))
) {
  /** @type {string} */
  let uniqueId = `${Date.now()}`;
  try {
    uniqueId = crypto.randomUUID();
  } catch { }

  /**
   * A unique symbol to prevent unauthorized access to the 'live-region' element.
   *  @type {Symbol}
   */
  const passkey = Symbol();

  /** @type {string} */
  const politeLiveRegionCustomElementName = `polite-live-region-${uniqueId}`;

  /** @type {string} */
  const assertiveLiveRegionCustomElementName = `assertive-live-region-${uniqueId}`;

  /**
   * @param {number} ms
   * @returns {Promise<void>}
   */
  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /** @param {Element} element */
  function getOwnerDocument(element) {
    // A named control can shadow ownerDocument on its form.
    return Reflect.get(Node.prototype, "ownerDocument", element);
  }

  /**
   * @param {Element} element
   * @param {{ checkInert?: boolean }} [options]
   */
  function isHidden(element, { checkInert = false } = {}) {
    // A named control can shadow DOM methods and properties on its form.
    const { matches, hasAttribute } = Element.prototype;
    const doc = getOwnerDocument(element);
    const root = /** @type {Document | ShadowRoot} */ (Node.prototype.getRootNode.call(element));
    const style = getComputedStyle(element);
    // Descendants can override inherited visibility. Some browsers
    // return empty visibility for nodes outside the flat tree.
    if (style.visibility !== "visible") return true;
    if (
      style.contentVisibility === "hidden" &&
      matches.call(element, '[hidden="until-found" i]')
    ) return true;

    // Only use a positive result to skip ancestor style checks. Elements
    // without boxes (e.g. display: contents) can still be accessible.
    const checkStyles = !Element.prototype.checkVisibility?.call(element);
    /** @type {Element | null} */
    let node = element;
    while (node) {
      if (checkInert && hasAttribute.call(node, "inert")) return true;
      // aria-hidden cannot hide the document roots or the focused control.
      if (
        node !== doc.documentElement &&
        node !== doc.body &&
        matches.call(node, '[aria-hidden="true" i]') &&
        root.activeElement !== element
      ) return true;

      if (checkStyles) {
        const css = node === element ? style : getComputedStyle(node);
        if (css.display === "none") return true;
        if (
          node !== element &&
          css.contentVisibility === "hidden" &&
          css.display !== "inline" &&
          css.display !== "contents"
        ) return true;
        if (matches.call(node, "details:not([open]) > :not(summary:first-of-type)")) return true;
      }

      if (node instanceof HTMLFormElement) {
        /** @type {ParentNode | null} */
        const parent = Reflect.get(Node.prototype, "parentNode", node);
        node = Reflect.get(Element.prototype, "assignedSlot", node) ||
          (parent instanceof ShadowRoot ? parent.host : Reflect.get(Node.prototype, "parentElement", node));
      } else {
        node = node.assignedSlot || node.parentElement ||
          (node.parentNode instanceof ShadowRoot ? node.parentNode.host : null);
      }
    }
    return false;
  }

  class Message {
    /** @type {Element} */
    element;

    /** @type {string} */
    message;

    /** @type {"high" | "normal"} */
    priority = "normal";

    /**
     * @param {object} message
     * @param {Element} message.element
     * @param {string} message.message
     * @param {"high" | "normal"} message.priority
     */
    constructor({ element, message, priority = "normal" }) {
      this.element = element;
      this.message = message;
      this.priority = priority;
    }

    /**
     * Whether this message can be announced.
     * @returns {boolean}
     */
    #canAnnounce() {
      return (
        this.element.isConnected &&
        !isHidden(this.element, { checkInert: true }) &&
        // If there is a modal element on the page, everything outside of it is implicitly inert.
        // This can be checked by seeing if the element is within the modal, if the modal is present.
        (getOwnerDocument(this.element)
          .querySelector(CSS.supports("selector(:modal)") ? ":modal" : "dialog[open]")
          ?.contains(this.element) ??
          true)
      );
    }

    /** @returns {Promise<void>} */
    async announce() {
      // Skip an unannounceable message.
      if (!this.#canAnnounce()) {
        return;
      }

      // Get root element
      let root = /** @type {Element | ShadowRoot | Document} */ (
        this.element.closest("dialog") || this.element.closest("[role='dialog']") || this.element.getRootNode()
      );
      if (!root || root instanceof Document) root = document.body;

      const liveRegionCustomElementName =
        this.priority === "high"
          ? assertiveLiveRegionCustomElementName
          : politeLiveRegionCustomElementName;
      let liveRegion = /** @type {LiveRegionCustomElement | null} */ (
        root.querySelector(liveRegionCustomElementName)
      );

      if (!liveRegion) {
        liveRegion = /** @type {LiveRegionCustomElement} */ (
          document.createElement(liveRegionCustomElementName)
        );
        root.append(liveRegion);
      }

      await sleep(250);
      liveRegion.handleMessage(passkey, this.message);
    }
  }

  const queue = new (class MessageQueue {
    /** @type {Message[]} */
    #queue = [];

    /** @type {Message | undefined | null} */
    #currentMessage;

    /**
     * Add the given message to the queue.
     * @param {Message} message
     * @returns {void}
     */
    enqueue(message) {
      // A hidden source may become visible while waiting. Keep connection,
      // inertness and modal checks at announcement time.
      if (message.element.isConnected && isHidden(message.element)) return;

      const { priority } = message;

      if (priority === "high") {
        // Insert after the last high-priority message, or at the beginning
        // @ts-ignore: ts(2550)
        const lastHighPriorityMessage = this.#queue.findLastIndex(
          (message) => message.priority === "high"
        );
        this.#queue.splice(lastHighPriorityMessage + 1, 0, message);
      } else {
        // Insert at the end
        this.#queue.push(message);
      }

      if (!this.#currentMessage) {
        this.#processNext();
      }
    }

    async #processNext() {
      this.#currentMessage = this.#queue.shift();
      if (!this.#currentMessage) return;
      await this.#currentMessage.announce();
      this.#processNext();
    }
  })();

  class LiveRegionCustomElement extends HTMLElement {
    #shadowRoot = this.attachShadow({ mode: "closed" });

    connectedCallback() {
      this.ariaAtomic = "true";
      this.style.marginLeft = "-1px";
      this.style.marginTop = "-1px";
      this.style.position = "absolute";
      this.style.width = "1px";
      this.style.height = "1px";
      this.style.overflow = "hidden";
      this.style.clipPath = "rect(0 0 0 0)";
      this.style.overflowWrap = "normal";
    }

    /**
     * @param {Symbol | null} key
     * @param {string} message
     */
    handleMessage(key = null, message = "") {
      if (passkey !== key) return;
      // This is a hack due to the way the aria live API works. A screen reader
      // will not read a live region again if the text is the same. Adding a
      // space character tells the browser that the live region has updated,
      // which will cause it to read again, but with no audible difference.
      if (this.#shadowRoot.textContent == message) message += "\u00A0";
      this.#shadowRoot.textContent = message;
    }
  }

  class PoliteLiveRegionCustomElement extends LiveRegionCustomElement {
    connectedCallback() {
      this.ariaLive = "polite";
      super.connectedCallback();
    }
  }

  class AssertiveLiveRegionCustomElement extends LiveRegionCustomElement {
    connectedCallback() {
      this.ariaLive = "assertive";
      super.connectedCallback();
    }
  }

  customElements.define(
    politeLiveRegionCustomElementName,
    PoliteLiveRegionCustomElement
  );
  customElements.define(
    assertiveLiveRegionCustomElementName,
    AssertiveLiveRegionCustomElement
  );

  /**
   * @param {string} message
   * @param {object} options
   * @param {"high" | "normal"} [options.priority]
   */
  const elementAriaNotify = function (
    message,
    { priority = "normal" } = {}
  ) {
    queue.enqueue(new Message({ element: this, message, priority }));
  };

  if (shouldBypassNativeAriaNotify || !("ariaNotify" in Element.prototype)) {
    Object.defineProperty(Element.prototype, "ariaNotify", {
      configurable: true,
      writable: true,
      value: elementAriaNotify,
    });
  }

  /**
   * @param {string} message
   * @param {object} options
   * @param {"high" | "normal"} [options.priority]
   */
  const documentAriaNotify = function (
    message,
    { priority = "normal" } = {}
  ) {
    queue.enqueue(new Message({ element: this.documentElement, message, priority }));
  };

  if (shouldBypassNativeAriaNotify || !("ariaNotify" in Document.prototype)) {
    Object.defineProperty(Document.prototype, "ariaNotify", {
      configurable: true,
      writable: true,
      value: documentAriaNotify,
    });
  }
}
