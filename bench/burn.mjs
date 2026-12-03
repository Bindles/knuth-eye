// Tiny CPU-bound target for the run end-to-end test.
// The optional first argument is the number of loop iterations.
function burn(n) {
  let state = 0;
  for (let index = 0; index < n; index += 1) state = (state + index * 7) % 1000003;
  return state;
}

const iterations = Number(process.argv[2] ?? 80000000);
let total = 0;
for (let round = 0; round < 40; round += 1) total += burn(iterations / 40);
console.log(total);
