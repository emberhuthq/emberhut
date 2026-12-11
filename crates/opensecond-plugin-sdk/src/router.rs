//! Safe `OpenApiRouter` wrapper passed to plugins registering HTTP routes under `/api/plugins/<id>/*`.

use std::fmt;

use utoipa_axum::router::{OpenApiRouter, UtoipaMethodRouter};

/// Scoped router builder wrapping `utoipa_axum::router::OpenApiRouter` so every plugin route is
/// captured in `OpenAPI` and never bypasses `routes!` hygiene.
#[derive(Clone, Default)]
pub struct PluginRouter {
    inner: OpenApiRouter<()>,
}

impl fmt::Debug for PluginRouter {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let path_count = self.inner.get_openapi().paths.paths.len();
        f.debug_struct("PluginRouter")
            .field("path_count", &path_count)
            .finish()
    }
}

impl PluginRouter {
    /// Creates an empty plugin router.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Adds a `utoipa_axum::routes!(...)` handler group to this plugin's sub-router.
    #[must_use]
    pub fn routes(self, routes: UtoipaMethodRouter<()>) -> Self {
        Self {
            inner: self.inner.routes(routes),
        }
    }

    /// Merges another stateless `OpenApiRouter` into this plugin's sub-router.
    #[must_use]
    pub fn merge(self, other: OpenApiRouter<()>) -> Self {
        Self {
            inner: self.inner.merge(other),
        }
    }

    /// Nests a stateless `OpenApiRouter` under a plugin-relative `path`.
    #[must_use]
    pub fn nest(self, path: &str, router: OpenApiRouter<()>) -> Self {
        Self {
            inner: self.inner.nest(path, router),
        }
    }

    /// Returns `true` when no `OpenAPI` routes have been registered.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.inner.get_openapi().paths.paths.is_empty()
    }

    /// Unwraps the inner `OpenApiRouter` for mounting by the kernel.
    #[must_use]
    pub fn into_inner(self) -> OpenApiRouter<()> {
        self.inner
    }
}
