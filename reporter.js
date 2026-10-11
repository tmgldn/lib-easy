export default async function * branchCoverageReporter(source) {
  for await (const event of source) {
    switch (event.type) {
      case 'test:coverage': {
        yield `${Number(event.data.summary.totals.coveredBranchPercent).toFixed(0)}`;
        break;
      }
    }
  }
}
