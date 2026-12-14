const mongoose = require('mongoose');

/**
 * Runs an async database operation inside a Mongoose transaction when no outer
 * session is supplied, preventing nested transactions while guaranteeing
 * rollback on failure and session cleanup in `finally`.
 */
async function runInTransaction(
  operation,
  {
    session: existingSession = null,
    startSession = () => mongoose.startSession(),
  } = {}
) {
  if (existingSession) {
    return operation(existingSession);
  }

  const session = await startSession();
  let transactionActive = false;
  let primaryError = null;

  try {
    session.startTransaction();
    transactionActive = true;

    const result = await operation(session);

    await session.commitTransaction();
    transactionActive = false;

    return result;
  } catch (error) {
    primaryError = error;
    if (transactionActive) {
      try {
        await session.abortTransaction();
      } catch {
        // Preserve the original failure rather than masking it.
      }
    }
    throw error;
  } finally {
    try {
      await session.endSession();
    } catch (endSessionError) {
      if (!primaryError) {
        throw endSessionError;
      }
    }
  }
}

module.exports = {
  runInTransaction,
};
