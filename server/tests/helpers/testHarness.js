'use strict';

/**
 * Isolated integration test harness for Member 4.
 *
 * Provides:
 *  1. An in-memory MongoDB/Mongoose-compatible model & aggregation engine
 *     so real aggregation pipelines execute end-to-end without requiring an
 *     external mongod daemon during CI/local runs.
 *  2. A lightweight Express-compatible Router & HTTP request injector so
 *     requests exercise routes, middleware, controllers, and services
 *     end-to-end without requiring TCP port binding.
 */

function getByPath(obj, pathStr) {
  if (!obj || typeof pathStr !== 'string') return undefined;
  const parts = pathStr.split('.');
  let cur = obj;
  for (const part of parts) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[part];
  }
  return cur;
}

function setByPath(obj, pathStr, value) {
  const parts = pathStr.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const part = parts[i];
    if (!cur[part] || typeof cur[part] !== 'object') {
      cur[part] = {};
    }
    cur = cur[part];
  }
  cur[parts[parts.length - 1]] = value;
}

function cloneDoc(doc) {
  return structuredClone(doc);
}

function compareValues(a, b) {
  const va = a instanceof Date ? a.getTime() : a;
  const vb = b instanceof Date ? b.getTime() : b;
  if (va === vb) return 0;
  if (va === undefined || va === null) return -1;
  if (vb === undefined || vb === null) return 1;
  if (va < vb) return -1;
  if (va > vb) return 1;
  return 0;
}

function formatDateWithTimezone(date, timezone = 'UTC') {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  if (timezone === 'UTC') {
    return d.toISOString().slice(0, 10);
  }
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function evalExpr(expr, doc) {
  if (expr === null || expr === undefined) return expr;
  if (expr instanceof Date) return expr;
  if (typeof expr === 'string') {
    if (expr.startsWith('$')) {
      return getByPath(doc, expr.slice(1));
    }
    return expr;
  }
  if (typeof expr !== 'object' || Array.isArray(expr)) {
    return expr;
  }

  if ('$ifNull' in expr) {
    for (const candidate of expr.$ifNull) {
      const val = evalExpr(candidate, doc);
      if (val !== null && val !== undefined) return val;
    }
    return null;
  }
  if ('$toString' in expr) {
    const val = evalExpr(expr.$toString, doc);
    return val === null || val === undefined ? '' : String(val);
  }
  if ('$eq' in expr) {
    const [a, b] = expr.$eq.map((item) => evalExpr(item, doc));
    return compareValues(a, b) === 0;
  }
  if ('$ne' in expr) {
    const [a, b] = expr.$ne.map((item) => evalExpr(item, doc));
    return compareValues(a, b) !== 0;
  }
  if ('$gt' in expr) {
    const [a, b] = expr.$gt.map((item) => evalExpr(item, doc));
    return compareValues(a, b) > 0;
  }
  if ('$gte' in expr) {
    const [a, b] = expr.$gte.map((item) => evalExpr(item, doc));
    return a !== null && a !== undefined && compareValues(a, b) >= 0;
  }
  if ('$lt' in expr) {
    const [a, b] = expr.$lt.map((item) => evalExpr(item, doc));
    return a !== null && a !== undefined && compareValues(a, b) < 0;
  }
  if ('$lte' in expr) {
    const [a, b] = expr.$lte.map((item) => evalExpr(item, doc));
    return a !== null && a !== undefined && compareValues(a, b) <= 0;
  }
  if ('$and' in expr) {
    return expr.$and.every((sub) => Boolean(evalExpr(sub, doc)));
  }
  if ('$or' in expr) {
    return expr.$or.some((sub) => Boolean(evalExpr(sub, doc)));
  }
  if ('$not' in expr) {
    const inner = Array.isArray(expr.$not) ? expr.$not[0] : expr.$not;
    return !evalExpr(inner, doc);
  }
  if ('$cond' in expr) {
    const [cond, whenTrue, whenFalse] = expr.$cond;
    return evalExpr(cond, doc) ? evalExpr(whenTrue, doc) : evalExpr(whenFalse, doc);
  }
  if ('$floor' in expr) {
    return Math.floor(Number(evalExpr(expr.$floor, doc)) || 0);
  }
  if ('$divide' in expr) {
    const [num, den] = expr.$divide.map((item) => Number(evalExpr(item, doc)) || 0);
    return den === 0 ? 0 : num / den;
  }
  if ('$multiply' in expr) {
    return expr.$multiply.reduce((acc, item) => acc * (Number(evalExpr(item, doc)) || 0), 1);
  }
  if ('$dateToString' in expr) {
    const spec = expr.$dateToString;
    const dateVal = evalExpr(spec.date, doc);
    return formatDateWithTimezone(dateVal, spec.timezone || 'UTC');
  }

  return expr;
}

function matchesCondition(doc, cond) {
  if (cond === null || cond === undefined) return true;
  if (typeof cond !== 'object' || Array.isArray(cond)) {
    return false;
  }

  for (const [key, expected] of Object.entries(cond)) {
    if (key === '$or') {
      if (!expected.some((sub) => matchesCondition(doc, sub))) return false;
      continue;
    }
    if (key === '$and') {
      if (!expected.every((sub) => matchesCondition(doc, sub))) return false;
      continue;
    }
    if (key === '$expr') {
      if (!evalExpr(expected, doc)) return false;
      continue;
    }

    const actual = getByPath(doc, key);
    if (
      expected !== null &&
      typeof expected === 'object' &&
      !(expected instanceof Date) &&
      !Array.isArray(expected)
    ) {
      const operators = Object.keys(expected).filter((k) => k.startsWith('$'));
      if (operators.length > 0) {
        for (const op of operators) {
          const rhs = expected[op];
          if (op === '$ne' && compareValues(actual, rhs) === 0) return false;
          if (op === '$eq' && compareValues(actual, rhs) !== 0) return false;
          if (op === '$gt' && (actual === undefined || actual === null || compareValues(actual, rhs) <= 0)) return false;
          if (op === '$gte' && (actual === undefined || actual === null || compareValues(actual, rhs) < 0)) return false;
          if (op === '$lt' && (actual === undefined || actual === null || compareValues(actual, rhs) >= 0)) return false;
          if (op === '$lte' && (actual === undefined || actual === null || compareValues(actual, rhs) > 0)) return false;
          if (op === '$exists') {
            const exists = actual !== undefined;
            if (Boolean(rhs) !== exists) return false;
          }
          if (op === '$in' && (!Array.isArray(rhs) || !rhs.includes(actual))) return false;
        }
        continue;
      }
    }

    if (compareValues(actual, expected) !== 0) {
      return false;
    }
  }

  return true;
}

function runSort(docs, sortSpec) {
  const entries = Object.entries(sortSpec);
  return [...docs].sort((a, b) => {
    for (const [field, dir] of entries) {
      const cmp = compareValues(getByPath(a, field), getByPath(b, field));
      if (cmp !== 0) {
        return dir < 0 ? -cmp : cmp;
      }
    }
    return 0;
  });
}

function runGroup(docs, groupSpec) {
  const groups = new Map();

  for (const doc of docs) {
    const groupKeyVal = evalExpr(groupSpec._id, doc);
    const mapKey = groupKeyVal === null || groupKeyVal === undefined ? '__null__' : String(groupKeyVal);
    if (!groups.has(mapKey)) {
      groups.set(mapKey, { _id: groupKeyVal, _items: [] });
    }
    groups.get(mapKey)._items.push(doc);
  }

  const out = [];
  for (const group of groups.values()) {
    const result = { _id: group._id };
    for (const [field, accSpec] of Object.entries(groupSpec)) {
      if (field === '_id') continue;
      if ('$first' in accSpec) {
        result[field] = evalExpr(accSpec.$first, group._items[0]);
      } else if ('$sum' in accSpec) {
        result[field] = group._items.reduce(
          (sum, item) => sum + (Number(evalExpr(accSpec.$sum, item)) || 0),
          0
        );
      } else if ('$avg' in accSpec) {
        const vals = group._items
          .map((item) => evalExpr(accSpec.$avg, item))
          .filter((v) => typeof v === 'number' && Number.isFinite(v));
        result[field] = vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
      } else if ('$max' in accSpec) {
        let best = null;
        for (const item of group._items) {
          const val = evalExpr(accSpec.$max, item);
          if (val !== null && val !== undefined) {
            if (best === null || compareValues(val, best) > 0) {
              best = val;
            }
          }
        }
        result[field] = best;
      }
    }
    out.push(result);
  }

  return out;
}

function executePipeline(initialDocs, pipeline, collectionsMap) {
  let docs = initialDocs.map(cloneDoc);

  for (const stage of pipeline) {
    if ('$match' in stage) {
      docs = docs.filter((d) => matchesCondition(d, stage.$match));
    } else if ('$addFields' in stage) {
      docs = docs.map((d) => {
        const next = cloneDoc(d);
        for (const [field, expr] of Object.entries(stage.$addFields)) {
          setByPath(next, field, evalExpr(expr, next));
        }
        return next;
      });
    } else if ('$sort' in stage) {
      docs = runSort(docs, stage.$sort);
    } else if ('$group' in stage) {
      docs = runGroup(docs, stage.$group);
    } else if ('$lookup' in stage) {
      const { from, localField, foreignField, as } = stage.$lookup;
      const targetDocs = collectionsMap.get(from) || [];
      docs = docs.map((d) => {
        const localVal = getByPath(d, localField);
        const matched = targetDocs
          .filter((td) => compareValues(getByPath(td, foreignField), localVal) === 0)
          .map(cloneDoc);
        return { ...d, [as]: matched };
      });
    } else if ('$unwind' in stage) {
      const cfg =
        typeof stage.$unwind === 'string'
          ? { path: stage.$unwind, preserveNullAndEmptyArrays: false }
          : stage.$unwind;
      const pathName = cfg.path.startsWith('$') ? cfg.path.slice(1) : cfg.path;
      const unwound = [];
      for (const d of docs) {
        const arr = getByPath(d, pathName);
        if (Array.isArray(arr) && arr.length > 0) {
          for (const item of arr) {
            const next = cloneDoc(d);
            setByPath(next, pathName, item);
            unwound.push(next);
          }
        } else if (cfg.preserveNullAndEmptyArrays) {
          const next = cloneDoc(d);
          setByPath(next, pathName, null);
          unwound.push(next);
        }
      }
      docs = unwound;
    } else if ('$skip' in stage) {
      docs = docs.slice(stage.$skip);
    } else if ('$limit' in stage) {
      docs = docs.slice(0, stage.$limit);
    } else if ('$count' in stage) {
      docs = docs.length > 0 ? [{ [stage.$count]: docs.length }] : [];
    } else if ('$facet' in stage) {
      const facetOut = {};
      for (const [facetName, subPipeline] of Object.entries(stage.$facet)) {
        facetOut[facetName] = executePipeline(docs, subPipeline, collectionsMap);
      }
      docs = [facetOut];
    }
  }

  return docs;
}

function createInMemoryDatabase() {
  const collections = new Map();

  function createModel(modelName, collectionName) {
    if (!collections.has(collectionName)) {
      collections.set(collectionName, []);
    }
    const store = collections.get(collectionName);
    let autoSeq = 1;

    return {
      modelName,
      collection: { name: collectionName },
      async find(filter = {}) {
        return store.filter((d) => matchesCondition(d, filter)).map(cloneDoc);
      },
      async findOne(filter = {}) {
        const found = store.find((d) => matchesCondition(d, filter));
        return found ? cloneDoc(found) : null;
      },
      async findById(id) {
        const found = store.find((d) => String(d._id) === String(id));
        return found ? cloneDoc(found) : null;
      },
      async countDocuments(filter = {}) {
        return store.filter((d) => matchesCondition(d, filter)).length;
      },
      async create(doc) {
        const copy = cloneDoc(doc);
        if (!copy._id) {
          copy._id = `${collectionName}_${autoSeq++}`;
        }
        store.push(copy);
        return cloneDoc(copy);
      },
      async insertMany(docs) {
        const created = [];
        for (const doc of docs) {
          created.push(await this.create(doc));
        }
        return created;
      },
      async updateOne(filter, update, opts = {}) {
        const idx = store.findIndex((d) => matchesCondition(d, filter));
        if (idx === -1) {
          if (opts.upsert && update && update.$setOnInsert) {
            const created = await this.create(update.$setOnInsert);
            return { matchedCount: 0, modifiedCount: 0, upsertedId: created._id };
          }
          return { matchedCount: 0, modifiedCount: 0 };
        }
        if (update && update.$set) {
          for (const [k, v] of Object.entries(update.$set)) {
            setByPath(store[idx], k, v);
          }
        }
        return { matchedCount: 1, modifiedCount: 1 };
      },
      async aggregate(pipeline) {
        return executePipeline(store, pipeline, collections);
      },
      _raw() {
        return store;
      },
    };
  }

  return {
    User: createModel('User', 'users'),
    RaceResult: createModel('RaceResult', 'raceresults'),
    Flag: createModel('Flag', 'flags'),
    Prompt: createModel('Prompt', 'prompts'),
  };
}

/**
 * Lightweight Express-compatible router & HTTP server for real HTTP integration
 * tests without external dependencies.
 */
function compileRoutePattern(pattern) {
  const keys = [];
  const escaped = pattern
    .split('/')
    .map((segment) => {
      if (segment.startsWith(':')) {
        keys.push(segment.slice(1));
        return '([^/]+)';
      }
      return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('/');
  return {
    regex: new RegExp(`^${escaped}/?$`),
    keys,
  };
}

function createTestExpress() {
  function createRouter() {
    const stack = [];

    function register(method, pathOrFn, ...handlers) {
      if (typeof pathOrFn === 'function') {
        stack.push({ type: 'use', prefix: '', handlers: [pathOrFn, ...handlers] });
        return;
      }
      if (method === 'USE') {
        stack.push({ type: 'use', prefix: pathOrFn, handlers });
        return;
      }
      const { regex, keys } = compileRoutePattern(pathOrFn);
      stack.push({ type: 'route', method, pattern: pathOrFn, regex, keys, handlers });
    }

    const router = {
      _stack: stack,
      use(pathOrFn, ...handlers) {
        register('USE', pathOrFn, ...handlers);
      },
      get(path, ...handlers) {
        register('GET', path, ...handlers);
      },
      post(path, ...handlers) {
        register('POST', path, ...handlers);
      },
      patch(path, ...handlers) {
        register('PATCH', path, ...handlers);
      },
      put(path, ...handlers) {
        register('PUT', path, ...handlers);
      },
      delete(path, ...handlers) {
        register('DELETE', path, ...handlers);
      },
      async handle(req, res, prefixMatched = '') {
        const relPath = req.path.slice(prefixMatched.length) || '/';
        const normalizedRel = relPath.startsWith('/') ? relPath : `/${relPath}`;

        for (const layer of stack) {
          if (res.headersSent) return true;

          if (layer.type === 'use') {
            if (!layer.prefix || normalizedRel === layer.prefix || normalizedRel.startsWith(`${layer.prefix}/`)) {
              for (const handler of layer.handlers) {
                if (handler && Array.isArray(handler._stack)) {
                  const handled = await handler.handle(req, res, prefixMatched + layer.prefix);
                  if (handled) return true;
                } else if (typeof handler === 'function') {
                  let nextCalled = false;
                  let nextErr = null;
                  await handler(req, res, (err) => {
                    nextCalled = true;
                    nextErr = err || null;
                  });
                  if (nextErr) throw nextErr;
                  if (res.headersSent) return true;
                  if (!nextCalled) return true;
                }
              }
            }
          } else if (layer.type === 'route' && layer.method === req.method) {
            const match = normalizedRel.match(layer.regex);
            if (match) {
              const params = {};
              layer.keys.forEach((key, idx) => {
                params[key] = decodeURIComponent(match[idx + 1]);
              });
              req.params = params;
              for (const handler of layer.handlers) {
                let nextCalled = false;
                let nextErr = null;
                await handler(req, res, (err) => {
                  nextCalled = true;
                  nextErr = err || null;
                });
                if (nextErr) throw nextErr;
                if (res.headersSent) return true;
                if (!nextCalled) return true;
              }
              return true;
            }
          }
        }
        return false;
      },
    };

    return router;
  }

  return {
    Router: createRouter,
  };
}

async function createHttpTestApp(mountFn) {
  const express = createTestExpress();
  const app = express.Router();
  mountFn(app, express);

  async function request(method, urlPath, options = {}) {
    const urlObj = new URL(urlPath, 'http://127.0.0.1');
    const query = {};
    for (const [k, v] of urlObj.searchParams.entries()) {
      query[k] = v;
    }

    const normalizedHeaders = {};
    if (options.headers) {
      for (const [k, v] of Object.entries(options.headers)) {
        normalizedHeaders[k.toLowerCase()] = v;
      }
    }

    let parsedBody = {};
    if (options.body !== undefined && options.body !== null) {
      parsedBody =
        typeof options.body === 'string' ? JSON.parse(options.body) : structuredClone(options.body);
    }

    const req = {
      method: method.toUpperCase(),
      url: urlPath,
      path: urlObj.pathname,
      headers: normalizedHeaders,
      query,
      params: {},
      body: parsedBody,
      user: null,
    };

    let responseBody = null;
    const res = {
      statusCode: 200,
      headersSent: false,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.headersSent = true;
        // Round-trip through JSON to match real HTTP wire serialization semantics
        responseBody = JSON.parse(JSON.stringify(payload));
        return this;
      },
    };

    try {
      const handled = await app.handle(req, res);
      if (!handled && !res.headersSent) {
        res.status(404).json({
          success: false,
          error: { code: 'NOT_FOUND', message: 'Route not found' },
        });
      }
    } catch (err) {
      if (!res.headersSent) {
        res.status(err.statusCode || 500).json({
          success: false,
          error: {
            code: err.code || 'INTERNAL_ERROR',
            message: err.message || 'Internal server error',
          },
        });
      }
    }

    return {
      status: res.statusCode,
      body: responseBody,
    };
  }

  return {
    baseUrl: '',
    request,
    close: async () => {},
  };
}

module.exports = {
  createInMemoryDatabase,
  createTestExpress,
  createHttpTestApp,
};
