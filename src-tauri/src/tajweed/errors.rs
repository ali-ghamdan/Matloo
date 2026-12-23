use crate::error::AppError;

use super::types::NativeTajweedError;

pub(crate) fn structured_error(
    code: &str,
    message: impl Into<String>,
    fix: Option<String>,
    needs: Option<String>,
) -> AppError {
    let payload = NativeTajweedError {
        code: code.to_string(),
        message: message.into(),
        fix,
        docs: None,
        needs,
    };
    AppError::Validation(serde_json::to_string(&payload).unwrap_or_else(|_| code.to_string()))
}
