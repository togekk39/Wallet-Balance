package app.luma.wallet;
import java.io.*;
import java.nio.*;
import static java.nio.charset.StandardCharsets.UTF_8;
class MainActivity {
    static String text(InputStream input, int max) throws IOException {
        if (input==null) throw new IOException();
        try (InputStream stream=input; ByteArrayOutputStream data=new ByteArrayOutputStream()) {
            byte[] buffer=new byte[16384];
            int length;
            while ((length=stream.read(buffer))!=-1) {
                if (data.size()+length>max) throw new IOException();
                data.write(buffer,0,length);
            }
            return UTF_8.newDecoder().decode(ByteBuffer.wrap(data.toByteArray())).toString();
        }
    }
}
