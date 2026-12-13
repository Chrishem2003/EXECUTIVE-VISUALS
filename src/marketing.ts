import "./platform/marketing.css";

const menu = document.querySelector<HTMLButtonElement>(".menu-toggle");
const nav = document.querySelector<HTMLElement>("#site-nav");

menu?.addEventListener("click", () => {
  const expanded = menu.getAttribute("aria-expanded") === "true";
  menu.setAttribute("aria-expanded", String(!expanded));
  nav?.classList.toggle("is-open", !expanded);
});

nav?.querySelectorAll<HTMLAnchorElement>("a").forEach((link) => {
  link.addEventListener("click", () => {
    menu?.setAttribute("aria-expanded", "false");
    nav.classList.remove("is-open");
  });
});

const year = document.querySelector<HTMLElement>("#year");
if (year) year.textContent = String(new Date().getFullYear());

const roiVolume = document.querySelector<HTMLInputElement>("#roi-volume");
const roiCost = document.querySelector<HTMLInputElement>("#roi-cost");
const roiCurrency = document.querySelector<HTMLSelectElement>("#roi-currency");
const roiReduction = document.querySelector<HTMLInputElement>("#roi-reduction");
const roiMonthly = document.querySelector<HTMLOutputElement>("#roi-monthly");
const roiAnnual = document.querySelector<HTMLOutputElement>("#roi-annual");
const roiMessage = document.querySelector<HTMLElement>("#roi-message");

const money = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2
});

function updateRoiScenario(): void {
  if (!roiVolume || !roiCost || !roiCurrency || !roiReduction || !roiMonthly || !roiAnnual || !roiMessage) return;

  const volume = Number(roiVolume.value);
  const cost = Number(roiCost.value);
  const reduction = Number(roiReduction.value);
  const currency = roiCurrency.value;
  const valid = roiVolume.value.trim() !== "" &&
    roiCost.value.trim() !== "" &&
    roiReduction.value.trim() !== "" &&
    Number.isInteger(volume) && volume >= 1 && volume <= 10000 &&
    Number.isFinite(cost) && cost > 0 && cost <= 100000 &&
    Number.isFinite(reduction) && reduction >= 0 && reduction <= 90 &&
    (currency === "USD" || currency === "UGX");

  if (!valid) {
    roiMonthly.textContent = "Enter your numbers";
    roiAnnual.textContent = "—";
    roiMessage.textContent = "Enter a monthly volume, current unit cost and an estimated reduction from 0% to 90%. This is a scenario, not a savings guarantee.";
    return;
  }

  const monthlySavings = volume * cost * reduction / 100;
  const formatter = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    maximumFractionDigits: currency === "UGX" ? 0 : 2
  });
  roiMonthly.textContent = formatter.format(monthlySavings);
  roiAnnual.textContent = formatter.format(monthlySavings * 12);
  roiMessage.textContent = "Illustrative scenario based only on your inputs. Actual results depend on provider costs, revisions, delivery requirements and workflow changes. No data is sent from this calculator.";
}

[roiVolume, roiCost, roiCurrency, roiReduction].forEach((field) => {
  field?.addEventListener("input", updateRoiScenario);
});
