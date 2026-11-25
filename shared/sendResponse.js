const sendResponse = (res, data) => {
    const responseData = {
      statusCode: data.statusCode,
      success: data.success,
      message: data.message || null,
      meta: data.meta || null || undefined,
      data: data.data || null || undefined,
      ...(data.summary !== undefined ? { summary: data.summary } : {}),
      ...(data.manufacturer !== undefined ? { manufacturer: data.manufacturer } : {}),
    };

    res.locals.responseMessage = responseData.message;
  
    res.status(data.statusCode).json(responseData);
  };
  
 module.exports = sendResponse
