//! Namespaced SQLite storage handle and parameter types for plugins.

use std::collections::BTreeMap;
use std::fmt;
use std::sync::Arc;

use futures_util::future::BoxFuture;
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::Value;

use crate::error::PluginError;

/// Positional bind parameter passed to [`PluginStoreHandle::execute`] and
/// [`PluginStoreHandle::query`].
#[derive(Clone, Debug, PartialEq)]
pub enum SqlParam {
    /// SQL `NULL`.
    Null,
    /// 64-bit signed integer (`INTEGER`).
    Integer(i64),
    /// 64-bit floating-point number (`REAL`).
    Real(f64),
    /// UTF-8 string (`TEXT`).
    Text(String),
    /// Raw byte buffer (`BLOB`).
    Blob(Vec<u8>),
}

impl From<i64> for SqlParam {
    fn from(value: i64) -> Self {
        Self::Integer(value)
    }
}

impl From<i32> for SqlParam {
    fn from(value: i32) -> Self {
        Self::Integer(i64::from(value))
    }
}

impl From<f64> for SqlParam {
    fn from(value: f64) -> Self {
        Self::Real(value)
    }
}

impl From<bool> for SqlParam {
    fn from(value: bool) -> Self {
        Self::Integer(i64::from(value))
    }
}

impl From<String> for SqlParam {
    fn from(value: String) -> Self {
        Self::Text(value)
    }
}

impl From<&str> for SqlParam {
    fn from(value: &str) -> Self {
        Self::Text(value.to_owned())
    }
}

impl From<Vec<u8>> for SqlParam {
    fn from(value: Vec<u8>) -> Self {
        Self::Blob(value)
    }
}

impl<T: Into<Self>> From<Option<T>> for SqlParam {
    fn from(value: Option<T>) -> Self {
        value.map_or(Self::Null, Into::into)
    }
}

/// Column-name-keyed JSON row returned by [`PluginStoreHandle::query`].
pub type SqlRow = BTreeMap<String, Value>;

/// Kernel-implemented isolated storage backend injected when `Capability::PluginStorage` is
/// declared.
pub trait PluginStorageBackend: Send + Sync + fmt::Debug {
    /// Owning plugin identifier.
    fn plugin_id(&self) -> &str;

    /// Required table prefix (`plugin_<id>_`).
    fn table_prefix(&self) -> &str;

    /// Executes a namespace-validated SQL statement, returning affected rows.
    fn execute<'a>(
        &'a self,
        sql: &'a str,
        params: Vec<SqlParam>,
    ) -> BoxFuture<'a, Result<u64, PluginError>>;

    /// Queries namespace-validated SQL, returning column-mapped rows.
    fn query<'a>(
        &'a self,
        sql: &'a str,
        params: Vec<SqlParam>,
    ) -> BoxFuture<'a, Result<Vec<SqlRow>, PluginError>>;

    /// Reads a scoped setting stored under `plugin:<id>:<key>`.
    fn get_setting<'a>(&'a self, key: &'a str)
    -> BoxFuture<'a, Result<Option<Value>, PluginError>>;

    /// Persists a scoped setting stored under `plugin:<id>:<key>`.
    fn set_setting<'a>(
        &'a self,
        key: &'a str,
        value: Value,
    ) -> BoxFuture<'a, Result<(), PluginError>>;

    /// Deletes a scoped setting under `plugin:<id>:<key>`.
    fn delete_setting<'a>(&'a self, key: &'a str) -> BoxFuture<'a, Result<(), PluginError>>;
}

/// Ergonomic handle over a [`PluginStorageBackend`] scoped to a single plugin.
#[derive(Clone, Debug)]
pub struct PluginStoreHandle {
    backend: Arc<dyn PluginStorageBackend>,
}

impl PluginStoreHandle {
    /// Wraps a kernel storage backend implementation.
    #[must_use]
    pub fn new(backend: Arc<dyn PluginStorageBackend>) -> Self {
        Self { backend }
    }

    /// Owning plugin identifier.
    #[must_use]
    pub fn plugin_id(&self) -> &str {
        self.backend.plugin_id()
    }

    /// Required SQL table prefix (`plugin_<id>_`).
    #[must_use]
    pub fn table_prefix(&self) -> &str {
        self.backend.table_prefix()
    }

    /// Executes a namespace-validated SQL statement with positional `?` parameters.
    ///
    /// # Errors
    ///
    /// [`PluginError::Storage`] when SQL touches unprefixed or foreign tables, or fails to run.
    pub async fn execute(&self, sql: &str, params: Vec<SqlParam>) -> Result<u64, PluginError> {
        self.backend.execute(sql, params).await
    }

    /// Executes a namespace-validated SQL query with positional `?` parameters.
    ///
    /// # Errors
    ///
    /// [`PluginError::Storage`] when SQL touches unprefixed or foreign tables, or fails to run.
    pub async fn query(
        &self,
        sql: &str,
        params: Vec<SqlParam>,
    ) -> Result<Vec<SqlRow>, PluginError> {
        self.backend.query(sql, params).await
    }

    /// Reads a JSON setting under `plugin:<id>:<key>`.
    ///
    /// # Errors
    ///
    /// [`PluginError::Storage`] if reading or deserializing fails.
    pub async fn get_setting(&self, key: &str) -> Result<Option<Value>, PluginError> {
        self.backend.get_setting(key).await
    }

    /// Reads a typed setting under `plugin:<id>:<key>`.
    ///
    /// # Errors
    ///
    /// [`PluginError::Storage`] if reading or JSON decoding fails.
    pub async fn get_setting_as<T: DeserializeOwned>(
        &self,
        key: &str,
    ) -> Result<Option<T>, PluginError> {
        let Some(value) = self.backend.get_setting(key).await? else {
            return Ok(None);
        };
        serde_json::from_value(value)
            .map(Some)
            .map_err(|err| PluginError::Storage(err.to_string()))
    }

    /// Persists a JSON setting under `plugin:<id>:<key>`.
    ///
    /// # Errors
    ///
    /// [`PluginError::Storage`] if writing fails.
    pub async fn set_setting(&self, key: &str, value: Value) -> Result<(), PluginError> {
        self.backend.set_setting(key, value).await
    }

    /// Persists a typed setting under `plugin:<id>:<key>`.
    ///
    /// # Errors
    ///
    /// [`PluginError::Storage`] if serializing or writing fails.
    pub async fn set_setting_as<T: Serialize>(
        &self,
        key: &str,
        value: &T,
    ) -> Result<(), PluginError> {
        let json =
            serde_json::to_value(value).map_err(|err| PluginError::Storage(err.to_string()))?;
        self.backend.set_setting(key, json).await
    }

    /// Deletes a setting under `plugin:<id>:<key>`.
    ///
    /// # Errors
    ///
    /// [`PluginError::Storage`] if deleting fails.
    pub async fn delete_setting(&self, key: &str) -> Result<(), PluginError> {
        self.backend.delete_setting(key).await
    }
}
