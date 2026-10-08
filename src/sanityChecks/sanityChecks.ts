export async function sanityChecks(): Promise<void> {
  await console.log("sanityChecks");

  // if empty OR has package.json file and it parses and has lib-easy as a devDependency
  // else
  //   report that lib-easy must be run in an empty directory to create a new project
  //   if package.json has lib-easy in dependencies, add an extra warning message

  // ensure git repo with git hooks installed
  // ensure prepublishOnly script
  // creates boilerplate hello world project if src directory does not exist
  // ensure everything else
  // throw if any of {bin,main,exports} cannot resolve to real files
  // install minimum wiring for lib-easy to function, merging where possible, replacing when not
}

// what is everything

// package.json
// tsconfig.json
// biome.json
// .gitignore
// node_modules/.bin/{tsc,biome} exist
// template readme
// LICENCE
// .vscode files
// .editorconfig
// .gitignore
