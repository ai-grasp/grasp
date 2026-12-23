/** Beispiel-Worker zum Ausprobieren der Workerverwaltung. */
let step = 0;
setInterval(() => {
  step++;
  if (step % 5 === 0) console.error(`Schritt ${step}: Beispiel-Warnung`);
  else console.log(`Schritt ${step}: arbeite …`);
}, 1000);
