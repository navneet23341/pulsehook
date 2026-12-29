const {pool} = require('./src/lib/db');

const testdb = async () =>{
    try{
        const result = await pool.query('select now()');
        console.log("database connection success");
        console.log(result.rows[0]);
    }
    catch(err){
        console.log("database connection failed ",err.message);
    }
    finally{
        await pool.end();
    }
}

testdb();

//test api key - 61a458ad503d3c4f4dc5522a44b4c4975de0b61f511e5e00a69fdd7fb998c374 name pulsehook test merchant