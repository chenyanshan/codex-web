// Optional views load versioned resources on first use.
(function installLazyFeature() {
  function createFeature({ globalName, path, dependencies = [], stylesheet, context, getOwner, onError, asyncMethods = [], fallbacks = {}, manualRetry = false }) {
    let renderer, styles, failure, generation = 0;
    const modules = [...dependencies, { globalName, path }].map(module => ({ ...module, pending: null, attempt: 0 }));
    const isInstalled = module => Boolean(globalThis[module.globalName]);
    const current = () => {
      if (!renderer && modules.every(isInstalled)) renderer = globalThis[globalName].createRenderer(context);
      return renderer;
    };
    function loadModule(module) {
      if (isInstalled(module)) return null;
      return module.pending ||= globalThis.CodexWebNetworkRecovery.bounded(async () => {
        const query = ++module.attempt === 1 ? '' : `&attempt=${module.attempt}`;
        await import(module.path + query);
        if (!isInstalled(module)) throw new Error('Could not load this view. Try again.');
      }, { timeoutMs: 12000 }).finally(() => { module.pending = null; });
    }
    async function ensure() {
      const readyStyles = stylesheet ? styles ||= globalThis.CodexWebLazyFeature.loadStylesheet(stylesheet).catch(error => { styles = null; throw error; }) : null;
      await Promise.all([readyStyles, ...modules.map(loadModule)]);
      return current();
    }
    return new Proxy({ ensure }, {
      get(target, name) {
        if (name === 'ensure') return target.ensure;
        if (name === 'retry') return () => { failure = null; generation++; };
        return (...args) => {
          const owner = getOwner(), ticket = generation;
          if (manualRetry && failure?.owner === owner) {
            if (asyncMethods.includes(name)) onError(failure.error);
            return fallbacks[name] ?? null;
          }
          if (current()) return renderer[name](...args);
          if (!asyncMethods.includes(name)) return fallbacks[name] ?? '';
          return ensure().then(view => owner === getOwner() && ticket === generation ? view[name](...args) : null)
            .catch(error => {
              if (owner === getOwner() && ticket === generation) {
                if (manualRetry) failure = { owner, error };
                onError(error);
              }
              return null;
            });
        };
      },
    });
  }
  function loadStylesheet(path) {
    return new Promise((resolve, reject) => {
      const link = document.createElement('link');
      const finish = error => {
        clearTimeout(timer);
        link.onload = link.onerror = null;
        if (error) { link.remove(); reject(error); } else resolve();
      };
      const timer = setTimeout(() => finish(new Error('Could not load this view. Try again.')), 12000);
      link.rel = 'stylesheet'; link.href = path;
      link.onload = () => finish();
      link.onerror = () => finish(new Error('Could not load this view. Try again.'));
      document.head.appendChild(link);
    });
  }
  globalThis.CodexWebLazyFeature = { createFeature, loadStylesheet };
}());
