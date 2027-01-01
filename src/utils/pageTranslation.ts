type TargetLanguage = "tr" | "en" | "ar";
type TranslationLanguage = Exclude<TargetLanguage, "tr">;
type AttributeTask = { element: Element; name: string; source: string };

const originals = new WeakMap<Text, string>();
const originalAttributes = new WeakMap<Element, Map<string, string>>();
const translatedAttributes = new WeakMap<Element, Map<string, string>>();
const translatedValue = new WeakMap<Text, string>();
const trackedAttributeElements = new Set<Element>();
const translatableAttributes = ["placeholder", "title", "aria-label", "alt"] as const;
const ignoredTags = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "SVG", "PATH", "TEXTAREA", "INPUT", "CODE", "PRE"]);
let observer: MutationObserver | null = null;
let currentTarget: TargetLanguage = "tr";
let translationRun = 0;
let scanQueued = false;
let activePendingElements = new Set<Element>();

const isTranslatable = (node: Text) => {
  const value = node.nodeValue || "";
  const parent = node.parentElement;
  if (!parent || !value.trim() || value.trim().length < 2 || ignoredTags.has(parent.tagName)) return false;
  if (parent.closest('[translate="no"],[data-no-auto-translate="true"],[contenteditable="true"],.notranslate,[aria-hidden="true"]')) return false;
  if (/^[\d\s.,:%+\-/#()]+$/.test(value.trim())) return false;
  return true;
};

function sourceFor(node: Text): string {
  return originals.get(node) ?? node.nodeValue ?? "";
}

function collectText(root: ParentNode = document): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const found: Text[] = [];
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const text = node as Text;
    if (!isTranslatable(text)) continue;
    if (!originals.has(text)) originals.set(text, text.nodeValue || "");
    found.push(text);
  }
  return found;
}

function collectAttributes(root: ParentNode = document, force = false): AttributeTask[] {
  const elements = root instanceof Element
    ? [root, ...Array.from(root.querySelectorAll("*"))]
    : Array.from(root.querySelectorAll("*"));
  const tasks: AttributeTask[] = [];
  for (const element of elements) {
    if (element.closest('[translate="no"],[data-no-auto-translate="true"],.notranslate,[aria-hidden="true"],[contenteditable="true"]')) continue;
    for (const name of translatableAttributes) {
      const value = element.getAttribute(name);
      if (!value || value.trim().length < 2 || /^[\d\s.,:%+\-/#()]+$/.test(value.trim())) continue;
      let originalsForElement = originalAttributes.get(element);
      if (!originalsForElement) {
        originalsForElement = new Map<string, string>();
        originalAttributes.set(element, originalsForElement);
      }
      const translatedForElement = translatedAttributes.get(element);
      const isPreviousTranslation = translatedForElement?.get(name) === value;
      if (isPreviousTranslation && !force) continue;
      if (!isPreviousTranslation) originalsForElement.set(name, value);
      const source = originalsForElement.get(name) ?? value;
      trackedAttributeElements.add(element);
      tasks.push({ element, name, source });
    }
  }
  return tasks;
}

async function requestTranslations(sources: string[], target: TranslationLanguage, runId: number): Promise<string[]> {
  const result: string[] = [];
  for (let offset = 0; offset < sources.length; offset += 35) {
    if (runId !== translationRun || currentTarget !== target) throw new Error("Translation was superseded.");
    const batch = sources.slice(offset, offset + 35);
    const response = await fetch("/api/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ texts: batch, target })
    });
    if (!response.ok) throw new Error("Translation service returned " + response.status);
    const data = await response.json();
    const translations = data?.translations;
    if (!Array.isArray(translations) || translations.length !== batch.length ||
        translations.some((value: unknown) => typeof value !== "string" || !value.trim())) {
      throw new Error("Translation response was incomplete.");
    }
    result.push(...translations);
  }
  return result;
}

function markPending(element: Element) {
  element.setAttribute("data-ic-translation-pending", "true");
  activePendingElements.add(element);
}
function clearPending(element: Element) {
  element.removeAttribute("data-ic-translation-pending");
  activePendingElements.delete(element);
}
function clearAllPending() {
  activePendingElements.forEach(element => element.removeAttribute("data-ic-translation-pending"));
  activePendingElements.clear();
}

function restoreTurkish() {
  trackedAttributeElements.forEach(element => {
    originalAttributes.get(element)?.forEach((value, name) => element.setAttribute(name, value));
    translatedAttributes.delete(element);
  });
  trackedAttributeElements.clear();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const text = node as Text;
    const source = originals.get(text);
    if (source !== undefined) text.nodeValue = source;
    translatedValue.delete(text);
  }
}

function applyAttributes(tasks: AttributeTask[], values: string[]) {
  tasks.forEach((task, index) => {
    if (!task.element.isConnected) return;
    task.element.setAttribute(task.name, values[index]);
    let map = translatedAttributes.get(task.element);
    if (!map) {
      map = new Map<string, string>();
      translatedAttributes.set(task.element, map);
    }
    map.set(task.name, values[index]);
  });
}

async function translateInitialPage(target: TranslationLanguage, runId: number) {
  const textNodes = collectText(document.body);
  const attributeTasks = collectAttributes(document.body, true);
  const sources = [
    ...textNodes.map(sourceFor),
    ...attributeTasks.map(task => task.source)
  ];
  const values = await requestTranslations(sources, target, runId);
  if (runId !== translationRun || currentTarget !== target) return;

  // Apply only after every text and attribute batch has succeeded.
  const textValues = values.slice(0, textNodes.length);
  const attributeValues = values.slice(textNodes.length);
  textNodes.forEach((text, index) => {
    if (!text.isConnected) return;
    text.nodeValue = textValues[index];
    translatedValue.set(text, textValues[index]);
  });
  applyAttributes(attributeTasks, attributeValues);
}

async function translateDynamicNodes(nodes: Text[], attributes: AttributeTask[], target: TranslationLanguage, runId: number) {
  const uniqueNodes = [...new Set(nodes)].filter(node => node.isConnected && isTranslatable(node));
  const uniqueAttributes = attributes.filter(task => task.element.isConnected);
  const pendingRoots = new Set<Element>();
  uniqueNodes.forEach(node => { if (node.parentElement) pendingRoots.add(node.parentElement); });
  uniqueAttributes.forEach(task => pendingRoots.add(task.element));
  pendingRoots.forEach(markPending);

  try {
    const sources = [...uniqueNodes.map(sourceFor), ...uniqueAttributes.map(task => task.source)];
    if (!sources.length) return;
    const values = await requestTranslations(sources, target, runId);
    if (runId !== translationRun || currentTarget !== target) return;
    uniqueNodes.forEach((node, index) => {
      if (!node.isConnected) return;
      node.nodeValue = values[index];
      translatedValue.set(node, values[index]);
    });
    applyAttributes(uniqueAttributes, values.slice(uniqueNodes.length));
  } catch (error) {
    console.error("Dynamic page translation failed; untranslated content remains concealed.", error);
    // Keep newly introduced content hidden rather than exposing mixed-language UI.
    return;
  } finally {
    if (runId === translationRun && currentTarget === target) pendingRoots.forEach(clearPending);
  }
}

export function installPageTranslation(target: TargetLanguage) {
  currentTarget = target;
  const runId = ++translationRun;
  observer?.disconnect();
  observer = null;
  clearAllPending();

  if (target === "tr") {
    restoreTurkish();
    document.documentElement.lang = "tr";
    document.documentElement.dir = "ltr";
    document.documentElement.removeAttribute("data-ic-translation-pending");
    document.documentElement.removeAttribute("data-ic-translation-error");
    return () => { translationRun += 1; };
  }

  document.documentElement.lang = target;
  document.documentElement.dir = target === "ar" ? "rtl" : "ltr";
  document.documentElement.setAttribute("data-ic-translation-pending", "true");
  document.documentElement.removeAttribute("data-ic-translation-error");

  void translateInitialPage(target, runId).then(() => {
    if (runId !== translationRun || currentTarget !== target) return;
    document.documentElement.removeAttribute("data-ic-translation-pending");
    observer = new MutationObserver(records => {
      if (scanQueued || currentTarget !== target || runId !== translationRun) return;
      scanQueued = true;
      queueMicrotask(() => {
        scanQueued = false;
        if (currentTarget !== target || runId !== translationRun) return;
        const freshNodes: Text[] = [];
        const freshAttributes: AttributeTask[] = [];
        records.forEach(record => {
          if (record.type === "attributes" && record.target instanceof Element) {
            freshAttributes.push(...collectAttributes(record.target));
          }
          if (record.type === "characterData" && record.target.nodeType === Node.TEXT_NODE) {
            const text = record.target as Text;
            if (translatedValue.has(text) && text.nodeValue === translatedValue.get(text)) return;
            originals.set(text, text.nodeValue || "");
            translatedValue.delete(text);
            if (isTranslatable(text)) freshNodes.push(text);
          }
          record.addedNodes.forEach(added => {
            if (added.nodeType === Node.TEXT_NODE) {
              const text = added as Text;
              if (isTranslatable(text)) {
                if (!originals.has(text)) originals.set(text, text.nodeValue || "");
                freshNodes.push(text);
              }
            } else if (added.nodeType === Node.ELEMENT_NODE) {
              freshNodes.push(...collectText(added as Element));
              freshAttributes.push(...collectAttributes(added as Element, true));
            }
          });
        });
        if (freshNodes.length || freshAttributes.length) {
          void translateDynamicNodes(freshNodes, freshAttributes, target, runId);
        }
      });
    });
    observer.observe(document.body, {
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: [...translatableAttributes],
      subtree: true
    });
  }).catch(error => {
    if (runId !== translationRun || currentTarget !== target) return;
    console.error("Full-page translation failed. The page is kept hidden to prevent partial translation.", error);
    document.documentElement.setAttribute("data-ic-translation-error", "true");
    document.documentElement.removeAttribute("data-ic-translation-pending");
  });

  return () => {
    translationRun += 1;
    observer?.disconnect();
    observer = null;
    clearAllPending();
    document.documentElement.removeAttribute("data-ic-translation-pending");
  };
}
