export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context);
  } catch (e) {
    if (e && e.code === "ERR_MODULE_NOT_FOUND" && /^\.{1,2}\//.test(specifier) && !/\.(m?js|cjs|jsx|json)$/i.test(specifier)) {
      return next(specifier + ".js", context);
    }
    throw e;
  }
}
