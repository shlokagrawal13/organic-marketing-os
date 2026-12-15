if (process.env.MOS_ISOLATED_TEST_HARNESS !== "true") {
  throw new Error("The platform operations test requires isolated services.");
}

// Only the API under test observes the jobs three minutes later. The live
// fixture workers must see fresh leases or they will recover the rows before
// the inspector can read them. Keep the service's real 60-second threshold.
const realNow = Date.now;
Date.now = () => realNow() + 180_000;
